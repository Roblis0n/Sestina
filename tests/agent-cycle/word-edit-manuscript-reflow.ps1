param(
  [Parameter(Mandatory = $true)][string]$Docx,
  [Parameter(Mandatory = $true)][string]$AreaRoot,
  [Parameter(Mandatory = $true)][string]$ReportPath,
  [string]$ParagraphBlockId,
  [string]$TableBlockId,
  [switch]$ParagraphOnly,
  [switch]$AddBodyComment
)

$ErrorActionPreference = 'Stop'
$word = $null
$probeDocument = $null
$document = $null
$wordProcessId = 0
$wordProcessStart = $null
$wordProcessPath = $null
$ownedWordProcess = $false
$wordOptions = $null
$originalUpdateLinksAtOpen = $null
$restoreUpdateLinksAtOpen = $false
$report = [ordered]@{
  status = 'failed'
  input = $null
  inputSha256 = $null
  editableCopy = $null
  editableCopySha256 = $null
  wordVersion = $null
  processId = $null
  processStartTime = $null
  processPath = $null
  processExited = $null
  bookmarkCountBefore = $null
  bookmarkCountAfter = $null
  anchorManifestBefore = $null
  anchorManifestAfter = $null
  baselineProjectionHash = $null
  generatorVersion = $null
  customManifestBeforeSha256 = $null
  customManifestAfterSha256 = $null
  baselineIdentity = $null
  paragraphBlockIdRequested = $ParagraphBlockId
  tableBlockIdRequested = $TableBlockId
  paragraphOnly = [bool]$ParagraphOnly
  addBodyComment = [bool]$AddBodyComment
  targetCandidateDiagnostics = $null
  paragraphEdit = $null
  tableCellEdit = $null
  bodyComment = $null
  originalInputUnchanged = $null
  error = $null
}

function Assert-InArea([string]$Path, [string]$Root) {
  $fullPath = [IO.Path]::GetFullPath($Path)
  $fullRoot = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $fullPath.StartsWith($fullRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to access a document outside the task area: $fullPath"
  }
  return $fullPath
}

function Get-Sha256([string]$Path) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [IO.File]::ReadAllBytes($Path)
    return ([BitConverter]::ToString($algorithm.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $algorithm.Dispose()
  }
}

function Get-DocxAnchorFacts([string]$Path) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::OpenRead($Path)
  try {
    $entry = $archive.GetEntry('word/document.xml')
    if (-not $entry) { throw 'DOCX is missing word/document.xml.' }
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $stream = $entry.Open()
    try {
      $reader = [Xml.XmlReader]::Create($stream, $settings)
      try {
        $xml = [Xml.XmlDocument]::new()
        $xml.XmlResolver = $null
        $xml.Load($reader)
      } finally {
        $reader.Dispose()
      }
    } finally {
      $stream.Dispose()
    }
    $namespaces = [Xml.XmlNamespaceManager]::new($xml.NameTable)
    $namespaces.AddNamespace('w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
    $starts = @($xml.SelectNodes('//w:bookmarkStart[starts-with(@w:name,"sestina_n_")]', $namespaces))
    $ends = @($xml.SelectNodes('//w:bookmarkEnd', $namespaces))
    $records = foreach ($start in $starts) {
      $id = $start.GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      $name = $start.GetAttribute('name', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      $matchingEnds = @($ends | Where-Object { $_.GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main') -eq $id })
      [PSCustomObject]@{ name = $name; id = $id; matchingEnds = $matchingEnds.Count }
    }
    $customEntry = $archive.GetEntry('docProps/custom.xml')
    $customManifest = $null
    if ($customEntry) {
      $customStream = $customEntry.Open()
      try {
        $customReader = [Xml.XmlReader]::Create($customStream, $settings)
        try {
          $customXml = [Xml.XmlDocument]::new()
          $customXml.XmlResolver = $null
          $customXml.Load($customReader)
        } finally {
          $customReader.Dispose()
        }
      } finally {
        $customStream.Dispose()
      }
      $customNamespaces = [Xml.XmlNamespaceManager]::new($customXml.NameTable)
      $customNamespaces.AddNamespace('cp', 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties')
      $properties = @($customXml.SelectNodes('/cp:Properties/cp:property', $customNamespaces))
      $manifestProperty = $properties | Where-Object { $_.GetAttribute('name') -eq 'SestinaReflowManifest' } | Select-Object -First 1
      if ($manifestProperty) { $customManifest = $manifestProperty.InnerText }
    }
    $duplicateNames = @($records | Group-Object name | Where-Object Count -gt 1 | ForEach-Object Name)
    $unpaired = @($records | Where-Object matchingEnds -ne 1 | ForEach-Object name)
    return [PSCustomObject]@{
      anchors = @($records | Sort-Object name)
      names = @($records | ForEach-Object name | Sort-Object -Unique)
      count = $records.Count
      duplicateNames = $duplicateNames
      unpairedNames = $unpaired
      customManifest = $customManifest
    }
  } finally {
    $archive.Dispose()
  }
}

function Set-DispatchProperty([object]$Target, [string]$Name, [object]$Value) {
  [void]$Target.GetType().InvokeMember(
    $Name,
    [Reflection.BindingFlags]::SetProperty,
    $null,
    $Target,
    @($Value)
  )
}

function Open-WordReflowDocument([object]$Documents, [string]$Path, [bool]$ReadOnly) {
  # Word's Documents.Open exposes sixteen optional COM parameters. Populate all
  # arguments explicitly through IDispatch so PowerShell's optional-argument
  # binder cannot select an inconsistent overload on this Office installation.
  $missing = [Type]::Missing
  $arguments = [object[]]::new(16)
  $arguments[0] = $Path
  $arguments[1] = $false # ConfirmConversions
  $arguments[2] = $ReadOnly
  $arguments[3] = $false # AddToRecentFiles
  $arguments[4] = $missing # PasswordDocument
  $arguments[5] = $missing # PasswordTemplate
  $arguments[6] = $false # Revert
  $arguments[7] = $missing # WritePasswordDocument
  $arguments[8] = $missing # WritePasswordTemplate
  $arguments[9] = $missing # Format
  $arguments[10] = $missing # Encoding
  $arguments[11] = $true # Visible
  $arguments[12] = $false # OpenAndRepair
  $arguments[13] = $missing # DocumentDirection
  $arguments[14] = $true # NoEncodingDialog
  $arguments[15] = $missing # XMLTransform
  $flags = [Reflection.BindingFlags]::InvokeMethod -bor [Reflection.BindingFlags]::Public -bor [Reflection.BindingFlags]::Instance
  return $Documents.GetType().InvokeMember('Open', $flags, $null, $Documents, $arguments)
}

function Get-BookmarkCandidates([object]$TargetDocument) {
  $result = @()
  $bookmarks = $TargetDocument.Bookmarks
  try {
    foreach ($bookmark in $bookmarks) {
      try {
        $name = [string]$bookmark.Name
        if (-not $name.StartsWith('sestina_n_', [StringComparison]::Ordinal)) { continue }
        $range = $bookmark.Range
        try {
          $text = [string]$range.Text
          $trimmed = $text.TrimEnd([char[]]@([char]13, [char]7, [char]11, [char]12, [char]32))
          if (-not $trimmed.Trim()) { continue }
          $inTable = $false
          $row = 0
          $column = 0
          try {
            $inTable = [bool]$range.Information(12)
            if ($inTable -and $range.Cells.Count -gt 0) {
              $row = [int]$range.Cells.Item(1).RowIndex
              $column = [int]$range.Cells.Item(1).ColumnIndex
            }
          } catch { }
          $result += [PSCustomObject]@{
            name = $name
            text = $trimmed
            inTable = $inTable
            row = $row
            column = $column
            start = [int]$range.Start
            end = [int]$range.End
          }
        } finally {
          [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($range)
        }
      } finally {
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmark)
      }
    }
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmarks)
  }
  return @($result | Sort-Object start, name)
}

function Get-PlainBookmark([object]$TargetDocument, [string]$Name) {
  $bookmarks = $TargetDocument.Bookmarks
  try {
    if (-not $bookmarks.Exists($Name)) { throw "Word did not retain the manuscript locator: $Name" }
    return $bookmarks.Item($Name)
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmarks)
  }
}

function Append-InsideBookmark([object]$TargetDocument, [string]$Name, [string]$Marker) {
  $bookmark = Get-PlainBookmark $TargetDocument $Name
  $bookmarkRange = $bookmark.Range
  try {
    $start = [int]$bookmarkRange.Start
    $end = [int]$bookmarkRange.End
    if ($end -le $start) { throw "Word returned an empty manuscript locator: $Name" }
    # Inserting at the bookmark's end boundary leaves the new text outside the
    # bookmark. Insert at the final character's interior boundary instead, so
    # the original first/last characters remain and Word expands the locator.
    $insertRange = $TargetDocument.Range($end - 1, $end - 1)
    try { $insertRange.InsertAfter(" $Marker ") }
    finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($insertRange) }
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmarkRange)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmark)
  }
  if (-not $TargetDocument.Bookmarks.Exists($Name)) { throw "Word removed the locator after editing its text: $Name" }
  $persisted = Get-PlainBookmark $TargetDocument $Name
  $persistedRange = $persisted.Range
  try {
    if (-not ([string]$persistedRange.Text).Contains($Marker)) {
      throw "The edit marker was outside the locator after insertion: $Name"
    }
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($persistedRange)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($persisted)
  }
}

function Add-OrdinaryBodyComment([object]$TargetDocument, [object]$ParagraphCandidate, [object]$ParagraphAnchor, [string]$CommentText) {
  $quoteLength = [Math]::Min(160, $ParagraphCandidate.text.Length - 2)
  if ($quoteLength -lt 20) { throw 'The selected body paragraph is too short for an ordinary comment regression.' }
  $quote = $ParagraphCandidate.text.Substring(0, $quoteLength)
  $commentRange = $TargetDocument.Range([int]$ParagraphCandidate.start, [int]$ParagraphCandidate.start + $quoteLength)
  $comments = $null
  $comment = $null
  try {
    if ([string]$commentRange.Text -ne $quote) { throw 'Word did not expose the unchanged paragraph quote at its original range.' }
    $comments = $TargetDocument.Comments
    $comment = $comments.Add($commentRange, $CommentText)
    if (-not $comment) { throw 'Word did not create the ordinary body comment.' }
    return @{
      anchor = $ParagraphCandidate.name
      sectionId = $ParagraphAnchor.sectionId
      blockId = $ParagraphAnchor.blockId
      nodeId = $ParagraphAnchor.nodeId
      quote = $quote
      commentText = $CommentText
      persisted = $false
    }
  } finally {
    if ($comment) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comment) }
    if ($comments) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comments) }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($commentRange)
  }
}

function Increment-NumericInsideBookmark([object]$TargetDocument, [string]$Name) {
  $bookmark = Get-PlainBookmark $TargetDocument $Name
  $range = $bookmark.Range
  try {
    $text = [string]$range.Text
    $match = [regex]::Match($text, '(?<![\w.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?![\w.])')
    if (-not $match.Success) { return $null }
    $number = [decimal]0
    if (-not [decimal]::TryParse($match.Value, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$number)) {
      throw "Word could not parse the synthetic numeric table-cell value: $($match.Value)"
    }
    $replacement = ($number + 1).ToString('0.################', [Globalization.CultureInfo]::InvariantCulture)
    if ($replacement.Length -ne $match.Value.Length) { throw 'The synthetic numeric increment must preserve the original table-cell value length.' }
    $changedIndex = -1
    for ($index = 0; $index -lt $replacement.Length; $index++) {
      if ($replacement[$index] -ne $match.Value[$index]) {
        if ($changedIndex -ge 0) { throw 'The synthetic numeric increment must change exactly one digit inside the original locator.' }
        $changedIndex = $index
      }
    }
    if ($changedIndex -lt 0) { throw 'The synthetic numeric value did not change.' }
    $numberRange = $TargetDocument.Range([int]$range.Start + $match.Index + $changedIndex, [int]$range.Start + $match.Index + $changedIndex + 1)
    try { $numberRange.Text = [string]$replacement[$changedIndex] } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($numberRange) }
    if (-not $TargetDocument.Bookmarks.Exists($Name)) { throw "Word removed the locator while changing a table-cell number: $Name" }
    $updated = Get-PlainBookmark $TargetDocument $Name
    try {
      if (-not ([string]$updated.Range.Text).Contains($replacement)) { throw "The numeric edit fell outside its locator: $Name" }
    } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($updated) }
    return @{ before = $match.Value; after = $replacement }
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($range)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmark)
  }
}

try {
  $area = [IO.Path]::GetFullPath($AreaRoot)
  $inputPath = Assert-InArea $Docx $area
  $reportPath = Assert-InArea $ReportPath $area
  if (-not (Test-Path -LiteralPath $inputPath -PathType Leaf)) { throw "DOCX does not exist: $inputPath" }
  $copyPath = Join-Path (Split-Path $reportPath -Parent) 'word-edited-manuscript.docx'
  [void](Assert-InArea $copyPath $area)
  if (Test-Path -LiteralPath $copyPath) { throw "Refusing to overwrite an existing Word edit copy: $copyPath" }
  $report.input = $inputPath
  $report.inputSha256 = Get-Sha256 $inputPath
  $before = Get-DocxAnchorFacts $inputPath
  if ($before.count -lt 2) { throw "The exported DOCX has too few manuscript locators: $($before.count)" }
  if ($before.duplicateNames.Count -gt 0) { throw "The exported DOCX contains duplicate locators: $($before.duplicateNames -join ', ')" }
  if ($before.unpairedNames.Count -gt 0) { throw "The exported DOCX contains unpaired locators: $($before.unpairedNames -join ', ')" }
  if (-not $before.customManifest) { throw 'The exported DOCX is missing SestinaReflowManifest.' }
  $manifest = $before.customManifest | ConvertFrom-Json
  if ($manifest.format -ne 'sestina-manuscript-docx-reflow' -or $manifest.schemaVersion -ne '1.0.0') {
    throw 'The exported DOCX has an unsupported SestinaReflowManifest format.'
  }
  $manifestNames = @($manifest.anchors | ForEach-Object { [string]$_.bookmark } | Sort-Object)
  if ($manifestNames.Count -ne $before.count -or @($manifestNames | Sort-Object -Unique).Count -ne $manifestNames.Count) {
    throw 'DOCX bookmarks do not map one-to-one to the frozen locator manifest.'
  }
  $actualNames = @($before.names | Sort-Object)
  if (Compare-Object -ReferenceObject $manifestNames -DifferenceObject $actualNames) {
    throw 'DOCX bookmark names differ from the frozen locator manifest.'
  }
  $report.baselineIdentity = $manifest.identity
  $report.baselineProjectionHash = $manifest.projectionHash
  $report.generatorVersion = $manifest.generatorVersion
  if (-not $report.baselineProjectionHash -or -not $report.generatorVersion) {
    throw 'The frozen DOCX manifest is missing its projection digest or generator version.'
  }
  $manifestBytes = [Text.Encoding]::UTF8.GetBytes($before.customManifest)
  $manifestHasher = [Security.Cryptography.SHA256]::Create()
  try { $manifestHash = $manifestHasher.ComputeHash($manifestBytes) } finally { $manifestHasher.Dispose() }
  $report.anchorManifestBefore = $before.anchors
  $report.bookmarkCountBefore = $before.count
  $report.customManifestBeforeSha256 = ([BitConverter]::ToString($manifestHash)).Replace('-', '').ToLowerInvariant()
  Copy-Item -LiteralPath $inputPath -Destination $copyPath
  $report.editableCopy = $copyPath

  $priorWordPids = @((Get-Process -Name WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }))
  $wordProgramId = [Type]::GetTypeFromProgID('Word.Application')
  if (-not $wordProgramId) { throw 'Word.Application ProgID is not registered.' }
  $word = [Activator]::CreateInstance($wordProgramId)
  $probeDocument = $word.Documents.Add()
  $hwnd = [IntPtr]$probeDocument.ActiveWindow.Hwnd
  if ($hwnd -eq [IntPtr]::Zero) { throw 'Word did not expose a window handle for its isolated probe document.' }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SestinaWordReflowProcess {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
'@
  [uint32]$identifiedProcessId = 0
  [void][SestinaWordReflowProcess]::GetWindowThreadProcessId($hwnd, [ref]$identifiedProcessId)
  if ($identifiedProcessId -eq 0 -or $priorWordPids -contains [int]$identifiedProcessId) {
    throw 'The Word probe window did not map to a new task-owned Word process.'
  }
  $wordProcessId = [int]$identifiedProcessId
  $report.processId = $wordProcessId
  $process = Get-Process -Id $wordProcessId -ErrorAction Stop
  $wordProcessStart = $process.StartTime.ToUniversalTime().ToString('o')
  $wordProcessPath = $process.Path
  $report.processStartTime = $wordProcessStart
  $report.processPath = $wordProcessPath
  $ownedWordProcess = $true
  [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
  $report.wordVersion = [string]$word.Version
  if (-not $wordProcessPath -or -not $wordProcessPath.Equals('C:\Program Files\Microsoft Office\Root\Office16\WINWORD.EXE', [StringComparison]::OrdinalIgnoreCase)) {
    throw "The new Word instance did not resolve to the expected executable: $wordProcessPath"
  }
  [void]$probeDocument.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument)
  $probeDocument = $null
  Set-DispatchProperty $word 'DisplayAlerts' 0
  Set-DispatchProperty $word 'AutomationSecurity' 3
  $wordOptions = $word.Options
  try {
    $originalUpdateLinksAtOpen = [bool]$wordOptions.GetType().InvokeMember(
      'UpdateLinksAtOpen',
      [Reflection.BindingFlags]::GetProperty,
      $null,
      $wordOptions,
      @()
    )
    $restoreUpdateLinksAtOpen = $true
    Set-DispatchProperty $wordOptions 'UpdateLinksAtOpen' $false
  }
  finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($wordOptions); $wordOptions = $null }
  $documents = $word.Documents
  try { $document = Open-WordReflowDocument $documents $copyPath $false }
  finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($documents) }
  if ($document.ReadOnly) { throw 'Word opened the task copy read-only.' }
  $beforeNames = @($before.names)
  $authorParagraphNames = @($manifest.anchors | Where-Object { $_.role -eq 'author' -and $_.nodeKind -eq 'paragraph' -and (-not $ParagraphBlockId -or $_.blockId -eq $ParagraphBlockId) } | ForEach-Object { [string]$_.bookmark })
  $authorTableCellNames = @()
  if (-not $ParagraphOnly) {
    $authorTableCellNames = @($manifest.anchors | Where-Object { $_.role -eq 'author' -and $_.nodeKind -eq 'table_cell' -and $_.nodeId -match '\.r\d+\.c\d+$' -and (-not $TableBlockId -or $_.blockId -eq $TableBlockId) } | ForEach-Object { [string]$_.bookmark })
  }
  $candidates = @(Get-BookmarkCandidates $document)
  # Preserve only the requested target COM facts if anchor matching fails. The
  # normalized prefix is for diagnostics of Word's own 40-character truncation;
  # the actual selection below still requires exact manifest-name equality.
  $diagnosticNames = @($authorParagraphNames)
  if (-not $ParagraphOnly) { $diagnosticNames += $authorTableCellNames }
  $targetPrefixes = @($diagnosticNames | ForEach-Object {
      if ($_.Length -gt 40) { $_.Substring(0, 40) } else { $_ }
    } | Sort-Object -Unique)
  $report.targetCandidateDiagnostics = @($candidates |
    Where-Object { $targetPrefixes -contains $_.name } |
    Select-Object name, text, inTable, row, column, start, end)
  if ($AddBodyComment) {
    $paragraph = $candidates | Where-Object { $authorParagraphNames -contains $_.name -and -not $_.inTable -and $_.text.Length -ge 40 } | Select-Object -First 1
    if (-not $paragraph) { $paragraph = $candidates | Where-Object { $authorParagraphNames -contains $_.name -and -not $_.inTable -and $_.text.Length -ge 20 } | Select-Object -First 1 }
  } else {
    $paragraph = $candidates | Where-Object { $authorParagraphNames -contains $_.name -and -not $_.inTable -and $_.text.Length -ge 40 } | Select-Object -First 1
    if (-not $paragraph) { $paragraph = $candidates | Where-Object { $authorParagraphNames -contains $_.name -and -not $_.inTable } | Select-Object -First 1 }
  }
  # Leave at least one source character before the insertion point. A one-
  # character numeric value makes End-1 equal the bookmark's start and cannot
  # prove that Word preserves the original locator while inserting the edit.
  $tableCell = $null
  if (-not $ParagraphOnly) {
    $tableCell = $candidates | Where-Object { $authorTableCellNames -contains $_.name -and $_.inTable -and $_.row -gt 1 -and $_.column -gt 1 -and $_.text.Length -ge 2 -and $_.text -match '[-+]?\d' } | Select-Object -First 1
    if (-not $tableCell) { $tableCell = $candidates | Where-Object { $authorTableCellNames -contains $_.name -and $_.inTable -and $_.row -gt 1 -and $_.column -gt 1 -and $_.text.Length -ge 2 } | Select-Object -First 1 }
    if (-not $tableCell) { throw 'No anchored ordinary table cell with at least two original characters is available for the actual Word edit.' }
  }
  if (-not $paragraph) { throw 'No anchored body paragraph is available for the actual Word edit.' }
  if ($AddBodyComment -and $paragraph.text.Length -lt 20) { throw 'The selected body paragraph is too short for an ordinary comment regression.' }
  if (-not $ParagraphOnly -and -not $tableCell) { throw 'No anchored ordinary table cell is available for the actual Word edit.' }
  if (-not $ParagraphOnly -and $paragraph.name -eq $tableCell.name) { throw 'Word selected the same locator for the body paragraph and table cell.' }
  $paragraphMarker = 'WORD_REFLOW_PARAGRAPH_EDIT_20261023'
  $paragraphAnchor = $manifest.anchors | Where-Object { $_.bookmark -eq $paragraph.name } | Select-Object -First 1
  if ($AddBodyComment) {
    $commentText = 'WORD_BODY_COMMENT_20261026: ordinary comment on unchanged source text.'
    $report.bodyComment = Add-OrdinaryBodyComment $document $paragraph $paragraphAnchor $commentText
  }
  $tableCellAnchor = $null
  if (-not $ParagraphOnly) { $tableCellAnchor = $manifest.anchors | Where-Object { $_.bookmark -eq $tableCell.name } | Select-Object -First 1 }
  Append-InsideBookmark $document $paragraph.name $paragraphMarker
  $report.paragraphEdit = @{ anchor = $paragraph.name; sectionId = $paragraphAnchor.sectionId; blockId = $paragraphAnchor.blockId; nodeId = $paragraphAnchor.nodeId; textBefore = $paragraph.text; marker = $paragraphMarker }
  if (-not $ParagraphOnly) {
    $numericEdit = Increment-NumericInsideBookmark $document $tableCell.name
    $report.tableCellEdit = @{ anchor = $tableCell.name; sectionId = $tableCellAnchor.sectionId; blockId = $tableCellAnchor.blockId; nodeId = $tableCellAnchor.nodeId; row = $tableCell.row; column = $tableCell.column; textBefore = $tableCell.text; numericEdit = $numericEdit }
    if (-not $numericEdit -or $numericEdit.before -ne $tableCell.text -or $numericEdit.after -ne '3.5') {
      throw 'Word did not change only the first digit of the original anchored table-cell value from 2.5 to 3.5.'
    }
  }
  $document.Save()
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null

  $documents = $word.Documents
  try { $document = Open-WordReflowDocument $documents $copyPath $true }
  finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($documents) }
  if (-not $document.Content.Text.Contains($paragraphMarker)) {
    throw 'Word did not persist the body text edit after save and reopen.'
  }
  if ($report.bodyComment) {
    $comments = $document.Comments
    $foundComment = $false
    try {
      for ($commentIndex = 1; $commentIndex -le $comments.Count; $commentIndex++) {
        $comment = $comments.Item($commentIndex)
        try {
          $commentRange = $comment.Range
          $scope = $comment.Scope
          try {
            $commentBody = ([string]$commentRange.Text).Trim([char[]]@([char]13, [char]7, [char]11, [char]12, [char]32))
            if ($commentBody -eq $report.bodyComment.commentText) {
              $scopeText = ([string]$scope.Text).TrimEnd([char[]]@([char]13, [char]7, [char]11, [char]12))
              if ($scopeText -ne $report.bodyComment.quote) {
                throw 'Word did not preserve the ordinary comment on the unchanged original paragraph quote.'
              }
              $report.bodyComment.persisted = $true
              $report.bodyComment.scopeText = $scopeText
              $report.bodyComment.commentCountAfter = [int]$comments.Count
              $foundComment = $true
            }
          } finally {
            [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($scope)
            [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($commentRange)
          }
        } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comment) }
      }
    } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comments) }
    if (-not $foundComment) { throw 'Word did not persist the ordinary body comment after save and reopen.' }
  }
  $afterCandidates = @(Get-BookmarkCandidates $document)
  $afterNames = @($afterCandidates | ForEach-Object name | Sort-Object -Unique)
  $editedAnchors = @($report.paragraphEdit)
  if (-not $ParagraphOnly) { $editedAnchors += $report.tableCellEdit }
  foreach ($markerRecord in $editedAnchors) {
    if (-not $document.Bookmarks.Exists($markerRecord.anchor)) { throw "Word dropped the edited manuscript locator: $($markerRecord.anchor)" }
    $persistedBookmark = $document.Bookmarks.Item($markerRecord.anchor)
    $persistedRange = $persistedBookmark.Range
    try {
      if ($markerRecord.anchor -eq $report.paragraphEdit.anchor) {
        if (-not ([string]$persistedRange.Text).Contains($markerRecord.marker)) { throw "Word did not retain the edited text inside its locator: $($markerRecord.anchor)" }
      } elseif ([string]$persistedRange.Text -ne $markerRecord.numericEdit.after) {
        throw "Word did not retain the complete numeric replacement inside its original locator: $($markerRecord.anchor)"
      }
    } finally {
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($persistedRange)
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($persistedBookmark)
    }
  }
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null
  $after = Get-DocxAnchorFacts $copyPath
  $afterNames = @($after.names)
  $lost = @($beforeNames | Where-Object { $afterNames -notcontains $_ })
  if ($lost.Count -gt 0) { throw "Word dropped manuscript locators after save: $($lost -join ', ')" }
  if ($after.count -ne $before.count) { throw "Word changed the anchored block count from $($before.count) to $($after.count)." }
  if ($after.duplicateNames.Count -gt 0) { throw "Word created duplicate locators: $($after.duplicateNames -join ', ')" }
  if ($after.unpairedNames.Count -gt 0) { throw "Word broke locator pairs: $($after.unpairedNames -join ', ')" }
  if ($after.customManifest -ne $before.customManifest) { throw 'Word changed the frozen export baseline manifest.' }
  $report.anchorManifestAfter = $after.anchors
  $report.bookmarkCountAfter = $after.count
  $report.customManifestAfterSha256 = $report.customManifestBeforeSha256
  $report.editableCopySha256 = Get-Sha256 $copyPath
  $report.originalInputUnchanged = (Get-Sha256 $inputPath) -eq $report.inputSha256
  if (-not $report.originalInputUnchanged) { throw 'Word edits changed the original exported DOCX.' }
  $report.status = 'complete'
} catch {
  $report.error = $_.Exception.Message
} finally {
  if ($probeDocument) {
    try { [void]$probeDocument.Close(0) } catch { }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument) } catch { }
  }
  if ($document) {
    try { [void]$document.Close(0) } catch { if (-not $report.error) { $report.error = "Document close failed: $($_.Exception.Message)" } }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) } catch { }
  }
  if ($word -and $ownedWordProcess) {
    if ($restoreUpdateLinksAtOpen) {
      $restoreOptions = $null
      try {
        $restoreOptions = $word.Options
        Set-DispatchProperty $restoreOptions 'UpdateLinksAtOpen' $originalUpdateLinksAtOpen
        $report.updateLinksAtOpenRestored = $true
      } catch {
        $report.updateLinksAtOpenRestored = $false
        if (-not $report.error) { $report.error = "Word option restoration failed: $($_.Exception.Message)" }
      } finally {
        if ($restoreOptions) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($restoreOptions) }
      }
    }
    try { $word.Quit() } catch { if (-not $report.error) { $report.error = "Word quit failed: $($_.Exception.Message)" } }
  }
  if ($word) {
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) } catch { }
    $word = $null
  }
  if ($ownedWordProcess -and $wordProcessId -gt 0) {
    $process = Get-Process -Id $wordProcessId -ErrorAction SilentlyContinue
    if ($process) {
      Start-Sleep -Milliseconds 300
      $process.Refresh()
      if (-not $process.HasExited -and $process.Path -and $process.Path.Equals($wordProcessPath, [StringComparison]::OrdinalIgnoreCase) -and $process.StartTime.ToUniversalTime().ToString('o') -eq $wordProcessStart) {
        try { Stop-Process -Id $wordProcessId -ErrorAction Stop } catch { if (-not $report.error) { $report.error = "Task-owned Word cleanup failed: $($_.Exception.Message)" } }
      }
    }
    $report.processExited = -not (Get-Process -Id $wordProcessId -ErrorAction SilentlyContinue)
    if (-not $report.processExited -and -not $report.error) { $report.error = 'The task-owned Word process did not exit after close.' }
  }
  if ($report.error) { $report.status = 'failed' }
  $json = $report | ConvertTo-Json -Depth 10
  [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
}

if ($report.status -ne 'complete') { throw "Word reflow edit failed: $($report.error)" }
