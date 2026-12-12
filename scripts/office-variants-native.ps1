# Invoked only by verify-office-variants-native.cjs on its own synthetic fixtures.
param(
    [Parameter(Mandatory)][ValidateSet("author", "verify")][string]$Mode,
    [Parameter(Mandatory)][string]$Directory
)
$ErrorActionPreference = 'Stop'
$Directory = [IO.Path]::GetFullPath($Directory)
if ([IO.Path]::GetFileName($Directory) -notmatch '^office-variants-[a-zA-Z0-9]{6}$') {
    throw 'Expected a private synthetic fixture directory'
}
$checks = [Collections.Generic.List[object]]::new()

function Assert-NativeValue($Actual, $Expected, [string]$Label) {
    if ($Actual -cne $Expected) { throw "$Label changed. Got [$Actual], expected [$Expected]." }
}

function New-OfficeVariant($App, [string]$Family, [string]$Path, [int]$FormatId) {
    if (Test-Path -LiteralPath $Path) { throw "Cannot overwrite $Path" }
    switch ($Family) {
        'Word' {
            $doc = $App.Documents.Add()
            try {
                $doc.Content.Text = "Hello garden" + [char]13 + "Keep paragraph" + [char]13
                $doc.Range(0,5).Font.Bold = -1
                $doc.Range(0,5).Font.Color = 255
                $doc.Sections.Item(1).Headers.Item(1).Range.Text = 'Header label'
                $end = $doc.Range($doc.Content.End - 1, $doc.Content.End - 1)
                $table = $doc.Tables.Add($end, 1, 2)
                $table.Cell(1,1).Range.Text = 'Table label'
                $table.Cell(1,2).Range.Text = 'Keep table'
                $doc.SaveAs2($Path, $FormatId, $false, '', $false)
            } finally { $doc.Close(0) }
        }
        'Excel' {
            $book = $App.Workbooks.Add(-4167)
            try {
                $sheet = $book.Worksheets.Item(1)
                $sheet.Name = 'Labels'
                $cell = $sheet.Range('A1')
                $cell.Value2 = 'Hello garden'
                $cell.Characters(1,5).Font.Bold = $true
                $cell.Characters(1,5).Font.Color = 255
                $cell.Interior.Color = 0xDCE6F1
                $sheet.Range('A3:B3').Merge()
                $sheet.Range('A3').Value2 = 'Keep merged'
                $sheet.Range('B2').Value2 = [double]21
                $sheet.Range('C2').Formula = '=B2*2'
                $book.SaveAs($Path, $FormatId)
            } finally { $book.Close($false) }
        }
        'PowerPoint' {
            $deck = $App.Presentations.Add(0)
            try {
                $slide = $deck.Slides.Add(1,12)
                $box = $slide.Shapes.AddTextbox(1,35,45,520,80)
                $box.Name = 'Fixture title'
                $box.TextFrame.TextRange.Text = 'Hello garden'
                $box.TextFrame.TextRange.Font.Size = 24
                $box.TextFrame.TextRange.Characters(1,5).Font.Bold = -1
                $box.TextFrame.TextRange.Characters(1,5).Font.Color.RGB = 255
                $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = 'Notes label'
                $second = $deck.Slides.Add(2,12)
                $second.Shapes.AddTextbox(1,40,60,520,80).TextFrame.TextRange.Text = 'Keep slide'
                $deck.SaveAs($Path, $FormatId)
            } finally { $deck.Saved = -1; $deck.Close() }
        }
    }
}

function Test-OfficeVariant($App, [string]$Family, [string]$Path, [string]$Variant) {
    $edited = $Variant -eq 'edited'
    $title = if ($edited) { 'Merhaba bahçe' } else { 'Hello garden' }
    $width = if ($edited) { 7 } else { 5 }
    switch ($Family) {
        'Word' {
            $doc = $App.Documents.Open($Path, $false, $true, $false)
            try {
                Assert-NativeValue $doc.Paragraphs.Item(1).Range.Text.Trim() $title 'Title'
                Assert-NativeValue $doc.Paragraphs.Item(2).Range.Text.Trim() 'Keep paragraph' 'Unedited paragraph'
                Assert-NativeValue $doc.Range(0,$width).Font.Bold -1 'Bold text'
                Assert-NativeValue $doc.Range(0,$width).Font.Color 255 'Text colour'
                $header = if ($edited) { 'Üstbilgi' } else { 'Header label' }
                Assert-NativeValue $doc.Sections.Item(1).Headers.Item(1).Range.Text.Trim() $header 'Header'
                Assert-NativeValue $doc.Tables.Count 1 'Table count'
                $cell = if ($edited) { 'Tablo hücresi' } else { 'Table label' }
                Assert-NativeValue $doc.Tables.Item(1).Cell(1,1).Range.Text.Trim([char]7,[char]13) $cell 'Table content'
                Assert-NativeValue $doc.Tables.Item(1).Cell(1,2).Range.Text.Trim([char]7,[char]13) 'Keep table' 'Unedited table cell'
            } finally { $doc.Close(0) }
        }
        'Excel' {
            $book = $App.Workbooks.Open($Path,0,$true)
            try {
                $sheet = $book.Worksheets.Item(1)
                Assert-NativeValue $sheet.Name 'Labels' 'Worksheet name'
                $cell = $sheet.Range('A1')
                Assert-NativeValue $cell.Value2 $title 'Cell text'
                Assert-NativeValue $cell.Characters(1,$width).Font.Bold $true 'Bold text'
                Assert-NativeValue $cell.Characters(1,$width).Font.Color 255 'Text colour'
                Assert-NativeValue $cell.Interior.Color 0xDCE6F1 'Cell shading'
                Assert-NativeValue $sheet.Range('A3').Value2 'Keep merged' 'Unedited cell'
                Assert-NativeValue $sheet.Range('A3').MergeArea.Address() '$A$3:$B$3' 'Merged region'
                Assert-NativeValue $sheet.Range('B2').Value2 21 'Numeric cell'
                Assert-NativeValue $sheet.Range('C2').Formula '=B2*2' 'Formula'
                Assert-NativeValue $sheet.Range('C2').Value2 42 'Computed cell'
            } finally { $book.Close($false) }
        }
        'PowerPoint' {
            # Open in the presentation object model with no window. Never start a show.
            $deck = $App.Presentations.Open($Path,-1,0,0)
            try {
                Assert-NativeValue $deck.Slides.Count 2 'Slides'
                $slide = $deck.Slides.Item(1)
                $box = $slide.Shapes.Item('Fixture title')
                Assert-NativeValue $box.Left 35 'Shape position'
                Assert-NativeValue $box.TextFrame.TextRange.Text $title 'Title'
                Assert-NativeValue $box.TextFrame.TextRange.Characters(1,$width).Font.Bold -1 'Bold text'
                Assert-NativeValue $box.TextFrame.TextRange.Characters(1,$width).Font.Color.RGB 255 'Text colour'
                $notes = if ($edited) { 'Sunum notu' } else { 'Notes label' }
                Assert-NativeValue $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text.Trim() $notes 'Speaker notes'
                Assert-NativeValue $deck.Slides.Item(2).Shapes.Item(1).TextFrame.TextRange.Text 'Keep slide' 'Unedited slide'
            } finally { $deck.Close() }
        }
    }
}

function Invoke-IsolatedOfficeChecks([string]$Family, [string]$ProcessName, $Formats) {
    # PowerPoint can reuse a running COM server. Do not attach to any open
    # instance or quit one containing another presentation, book or document.
    if (Get-Process -Name $ProcessName -ErrorAction SilentlyContinue) {
        throw "$Family already has a running instance. No changes were made to it."
    }
    $app = New-Object -ComObject "$Family.Application"
    $collection = switch ($Family) { 'Word' { 'Documents' } 'Excel' { 'Workbooks' } 'PowerPoint' { 'Presentations' } }
    $owned = $false
    try {
        if ($app.$collection.Count -ne 0) { throw "$Family has other open documents." }
        $owned = $true
        $security = $app.AutomationSecurity
        $alerts = $app.DisplayAlerts
        $app.AutomationSecurity = 3
        Assert-NativeValue $app.AutomationSecurity 3 'Disable automated macro execution'
        if ($Family -eq 'PowerPoint') { $app.DisplayAlerts = 1 }
        else { $app.DisplayAlerts = 0; $app.Visible = $false }
        $version = $app.Version
        foreach ($extension in $Formats.Keys) {
            $variants = if ($Mode -eq 'author') { @('source') } else { @('copy','edited') }
            foreach ($variant in $variants) {
                $path = Join-Path $Directory "$variant\fixture.$extension"
                if ($Mode -eq 'author') { New-OfficeVariant $app $Family $path $Formats[$extension] }
                else { Test-OfficeVariant $app $Family $path $variant }
                $checks.Add([ordered]@{ application=$Family; version=$version; extension=$extension; variant=$variant })
                Write-Output "PASS $Family $version $extension $variant"
            }
        }
    } finally {
        if ($owned) {
            $app.DisplayAlerts = $alerts
            $app.AutomationSecurity = $security
            if ($app.$collection.Count -eq 0) { $app.Quit() }
        }
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
    }
}
Invoke-IsolatedOfficeChecks 'Word' 'WINWORD' ([ordered]@{ docm=13; dotx=14; dotm=15 })
Invoke-IsolatedOfficeChecks 'Excel' 'EXCEL' ([ordered]@{ xlsm=52; xltx=54; xltm=53 })
Invoke-IsolatedOfficeChecks 'PowerPoint' 'POWERPNT' ([ordered]@{ pptm=25; ppsx=28; ppsm=29; potx=26; potm=27 })
[IO.File]::WriteAllText((Join-Path $Directory "$Mode.json"), (ConvertTo-Json -InputObject $checks -Depth 10), [Text.UTF8Encoding]::new($false))
