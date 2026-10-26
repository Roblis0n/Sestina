param(
  [Parameter(Mandatory = $true)][string]$Docx,
  [Parameter(Mandatory = $true)][string]$AreaRoot,
  [Parameter(Mandatory = $true)][string]$OutputDirectory,
  [Parameter(Mandatory = $true)][string]$ReportPath,
  [ValidateRange(2, 1000)][int]$MinimumEditableTableRows = 60,
  [ValidateRange(2, 32)][int]$MinimumEditableTableColumns = 4
)

$ErrorActionPreference = 'Stop'
$word = $null
$document = $null
$probeDocument = $null
$wordProcessId = 0
$wordProcessStart = $null
$wordProcessPath = $null
$ownedWordProcess = $false
$script:stageLogPath = $null
$script:currentStage = 'starting'
$report = [ordered]@{
  status = 'failed'
  input = $null
  pdf = $null
  wordVersion = $null
  processId = $null
  processStartTime = $null
  processPath = $null
  sourceWindowHandle = $null
  processExited = $null
  pages = $null
  paragraphs = $null
  tables = $null
  inlineImages = $null
  inputSha256 = $null
  pdfSha256 = $null
  nativeDispatchScript = $null
  nativeDispatchOutput = $null
  editableCopyPath = $null
  editableCopySha256 = $null
  editabilityProof = $null
  minimumEditableTableRows = $MinimumEditableTableRows
  minimumEditableTableColumns = $MinimumEditableTableColumns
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

function Set-DispatchProperty([object]$Target, [string]$Name, [object]$Value) {
  [void]$Target.GetType().InvokeMember(
    $Name,
    [Reflection.BindingFlags]::SetProperty,
    $null,
    $Target,
    @($Value)
  )
}

function Read-NativeMetric([string[]]$Lines, [string]$Name) {
  $prefix = $Name + '='
  $match = @($Lines | Where-Object { $_.StartsWith($prefix, [StringComparison]::Ordinal) } | Select-Object -First 1)
  if ($match.Count -ne 1) { throw "The native Word dispatch did not report $Name." }
  return [int]$match[0].Substring($prefix.Length)
}

function Write-Stage([string]$Stage) {
  $script:currentStage = $Stage
  if ($script:stageLogPath) {
    $line = [DateTime]::UtcNow.ToString('o') + ' ' + $Stage + [Environment]::NewLine
    [IO.File]::AppendAllText($script:stageLogPath, $line, [Text.UTF8Encoding]::new($false))
  }
}

try {
  $area = [IO.Path]::GetFullPath($AreaRoot)
  $docxPath = Assert-InArea $Docx $area
  $outputDir = Assert-InArea $OutputDirectory $area
  $reportPath = Assert-InArea $ReportPath $area
  $script:stageLogPath = $reportPath + '.stages.log'
  if (Test-Path -LiteralPath $script:stageLogPath) { throw "Refusing to overwrite an existing stage log: $script:stageLogPath" }
  if (-not (Test-Path -LiteralPath $docxPath -PathType Leaf)) { throw "DOCX does not exist: $docxPath" }
  if (-not (Test-Path -LiteralPath $area -PathType Container)) { throw "Task area does not exist: $area" }
  $wordExe = 'C:\Program Files\Microsoft Office\Root\Office16\WINWORD.EXE'
  if (-not (Test-Path -LiteralPath $wordExe -PathType Leaf)) { throw "Expected local Word installation is missing: $wordExe" }
  if (-not (Test-Path -LiteralPath $outputDir -PathType Container)) {
    [void](New-Item -ItemType Directory -Path $outputDir)
  }
  $pdfPath = Join-Path $outputDir 'word-rendered.pdf'
  if (Test-Path -LiteralPath $pdfPath) { throw "Refusing to overwrite an existing task output: $pdfPath" }
  $report.input = $docxPath
  $report.pdf = $pdfPath
  $report.inputSha256 = Get-Sha256 $docxPath
  Write-Stage 'inputs-validated-and-hashed'

  $priorWordPids = @((Get-Process -Name WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }))
  Write-Stage 'before-word-com-create'
  $wordProgramId = [Type]::GetTypeFromProgID('Word.Application')
  if (-not $wordProgramId) { throw 'Word.Application ProgID is not registered.' }
  $word = [Activator]::CreateInstance($wordProgramId)
  Write-Stage 'word-com-created'
  $probeDocument = $word.Documents.Add()
  Write-Stage 'probe-document-created'
  $hwndValue = [IntPtr]$probeDocument.ActiveWindow.Hwnd
  if ($hwndValue -eq [IntPtr]::Zero) { throw 'Word did not expose a window handle for its isolated probe document.' }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SestinaWordWindowProcess {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
'@
  [uint32]$identifiedProcessId = 0
  [void][SestinaWordWindowProcess]::GetWindowThreadProcessId($hwndValue, [ref]$identifiedProcessId)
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
  Write-Stage "probe-window-mapped-to-word-process-$wordProcessId"
  if (-not $wordProcessPath -or -not $wordProcessPath.Equals($wordExe, [StringComparison]::OrdinalIgnoreCase)) {
    throw "The new Word instance did not resolve to the expected executable: $wordProcessPath"
  }
  $report.wordVersion = [string]$word.Version
  [void]$probeDocument.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument)
  $probeDocument = $null
  if ($word.Documents.Count -ne 0) { throw 'The isolated Word instance retained the probe document unexpectedly.' }
  Write-Stage 'probe-document-closed'

  Set-DispatchProperty $word 'DisplayAlerts' 0
  Write-Stage 'word-alerts-disabled'
  Set-DispatchProperty $word 'AutomationSecurity' 3
  Write-Stage 'word-automation-security-disabled'
  $document = $word.Documents.Open($docxPath, $false, $true, $false)
  Write-Stage 'source-docx-opened-read-only'
  $document.Repaginate()
  Write-Stage 'source-docx-repaginated'
  $report.pages = [int]$document.ComputeStatistics(2)
  $report.paragraphs = [int]$document.Paragraphs.Count
  $report.tables = [int]$document.Tables.Count
  $report.inlineImages = [int]$document.InlineShapes.Count
  Write-Stage 'source-docx-counts-read'
  if ($report.pages -lt 1) { throw 'Word reported no rendered pages.' }
  $sourceWindowHandle = [IntPtr]$document.ActiveWindow.Hwnd
  if ($sourceWindowHandle -eq [IntPtr]::Zero) { throw 'The source DOCX has no Word window handle.' }
  [uint32]$sourceWindowProcessId = 0
  [void][SestinaWordWindowProcess]::GetWindowThreadProcessId($sourceWindowHandle, [ref]$sourceWindowProcessId)
  if ([int]$sourceWindowProcessId -ne $wordProcessId) { throw "The source DOCX window mapped to PID $sourceWindowProcessId instead of the owned Word PID $wordProcessId." }
  $report.sourceWindowHandle = $sourceWindowHandle.ToInt64()
  Write-Stage "source-docx-window-mapped-to-owned-process-$wordProcessId"

  $nativeSource = Join-Path $PSScriptRoot 'word-export-native-dispatch.vbs'
  if (-not (Test-Path -LiteralPath $nativeSource -PathType Leaf)) { throw "Native Word export helper is missing: $nativeSource" }
  $nativeScriptPath = Join-Path $outputDir 'word-export-native-dispatch.vbs'
  if (Test-Path -LiteralPath $nativeScriptPath) { throw "Refusing to overwrite existing native dispatch script: $nativeScriptPath" }
  [IO.File]::WriteAllText($nativeScriptPath, [IO.File]::ReadAllText($nativeSource), [Text.UnicodeEncoding]::new($false, $true))
  $report.nativeDispatchScript = $nativeScriptPath
  $cscriptPath = Join-Path $env:SystemRoot 'System32\cscript.exe'
  if (-not (Test-Path -LiteralPath $cscriptPath -PathType Leaf)) { throw "Windows Script Host is missing: $cscriptPath" }
  Write-Stage 'before-native-idispatch-pdf-export'
  $nativeOutput = @(& $cscriptPath '//NoLogo' $nativeScriptPath $docxPath $pdfPath $area $sourceWindowHandle.ToInt64().ToString() 2>&1 | ForEach-Object { [string]$_ })
  $nativeExitCode = $LASTEXITCODE
  $report.nativeDispatchOutput = $nativeOutput
  if ($nativeExitCode -ne 0) { throw "Native Word PDF export failed (cscript exit $nativeExitCode): $($nativeOutput -join ' | ')" }
  $nativePages = Read-NativeMetric $nativeOutput 'word-pages'
  $nativeParagraphs = Read-NativeMetric $nativeOutput 'word-paragraphs'
  $nativeTables = Read-NativeMetric $nativeOutput 'word-tables'
  $nativeImages = Read-NativeMetric $nativeOutput 'word-inline-images'
  if ($nativePages -ne $report.pages -or $nativeParagraphs -ne $report.paragraphs -or $nativeTables -ne $report.tables -or $nativeImages -ne $report.inlineImages) {
    throw "Native dispatch Word counts differ from COM counts: pages $nativePages/$($report.pages), paragraphs $nativeParagraphs/$($report.paragraphs), tables $nativeTables/$($report.tables), inline images $nativeImages/$($report.inlineImages)."
  }
  Write-Stage 'word-pdf-exported-native-idispatch'
  if (-not (Test-Path -LiteralPath $pdfPath -PathType Leaf) -or (Get-Item -LiteralPath $pdfPath).Length -lt 1) {
    throw 'Word did not produce a non-empty PDF rendering.'
  }
  $report.pdfSha256 = Get-Sha256 $pdfPath

  # Prove that the exported DOCX can be edited in Word itself. Keep all edits in
  # a task-owned copy and leave the exact export bytes untouched.
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null
  Write-Stage 'source-docx-closed'
  $editablePath = Join-Path $outputDir '可编辑性验收副本.docx'
  if (Test-Path -LiteralPath $editablePath) { throw "Refusing to overwrite an existing editability proof: $editablePath" }
  Copy-Item -LiteralPath $docxPath -Destination $editablePath
  Write-Stage 'editable-copy-created'
  $paragraphMarker = 'WORD_EDITABILITY_PARAGRAPH_MARKER'
  $tableCellMarker = 'WORD_EDITABILITY_TABLE_CELL_MARKER'
  $document = $word.Documents.Open($editablePath, $false, $false, $false)
  Write-Stage 'editable-copy-opened-writable'
  if ($document.ReadOnly) { throw 'Word opened the task copy read-only; editability was not proved.' }
  $editableParagraphsBefore = [int]$document.Paragraphs.Count

  $endRange = $document.Content
  $endRange.Collapse(0)
  $endRange.InsertAfter($paragraphMarker)
  $endRange.InsertParagraphAfter()
  Write-Stage 'editable-paragraph-added'
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($endRange)

  $editableTable = $null
  for ($tableIndex = 1; $tableIndex -le $document.Tables.Count; $tableIndex += 1) {
    $candidate = $document.Tables.Item($tableIndex)
    if ($candidate.Rows.Count -ge $MinimumEditableTableRows -and $candidate.Columns.Count -ge $MinimumEditableTableColumns) {
      $editableTable = $candidate
      break
    }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($candidate)
  }
  if (-not $editableTable) { throw "Word did not expose the requested ${MinimumEditableTableRows}-row, ${MinimumEditableTableColumns}-column manuscript table as an editable native table." }
  $targetRow = [int]$editableTable.Rows.Count
  $targetColumn = [int]$editableTable.Columns.Count
  $cellRange = $editableTable.Cell($targetRow, $targetColumn).Range
  $cellRange.End = $cellRange.End - 1
  $cellRange.Collapse(0)
  $cellRange.InsertAfter(" $tableCellMarker")
  Write-Stage 'editable-table-cell-updated'
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($cellRange)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($editableTable)
  $document.Save()
  Write-Stage 'editable-copy-saved'
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null

  $document = $word.Documents.Open($editablePath, $false, $true, $false)
  Write-Stage 'editable-copy-reopened-read-only'
  $reopenedText = [string]$document.Content.Text
  if (-not $reopenedText.Contains($paragraphMarker)) { throw 'The added Word paragraph was not persisted in the editable task copy.' }
  if ($document.ReadOnly -ne $true) { throw 'The verification reopen was expected to be read-only.' }
  $editableParagraphsAfter = [int]$document.Paragraphs.Count
  if ($editableParagraphsAfter -le $editableParagraphsBefore) { throw 'The new Word paragraph did not increase the editable paragraph count.' }
  $persistedCellMarker = $false
  for ($tableIndex = 1; $tableIndex -le $document.Tables.Count; $tableIndex += 1) {
    $candidate = $document.Tables.Item($tableIndex)
    if ($candidate.Rows.Count -ge $MinimumEditableTableRows -and $candidate.Columns.Count -ge $MinimumEditableTableColumns) {
      $cellText = [string]$candidate.Cell($candidate.Rows.Count, $candidate.Columns.Count).Range.Text
      $persistedCellMarker = $cellText.Contains($tableCellMarker)
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($candidate)
      break
    }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($candidate)
  }
  if (-not $persistedCellMarker) { throw 'The edited Word table cell was not persisted in the editable task copy.' }
  Write-Stage 'editability-markers-verified'
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null
  $finalInputSha = Get-Sha256 $docxPath
  if ($finalInputSha -ne $report.inputSha256) { throw 'Word editability proof changed the original exported DOCX bytes.' }
  $editableSha = Get-Sha256 $editablePath
  if ($editableSha -eq $report.inputSha256) { throw 'Word edits did not change the isolated editability proof copy.' }
  $report.editableCopyPath = $editablePath
  $report.editableCopySha256 = $editableSha
  $report.editabilityProof = @{
    paragraphMarker = $paragraphMarker
    paragraphPersistedAfterReopen = $reopenedText.Contains($paragraphMarker)
    paragraphCountBeforeEdit = $editableParagraphsBefore
    paragraphCountAfterReopen = $editableParagraphsAfter
    tableCellMarker = $tableCellMarker
    tableCellPersistedAfterReopen = $persistedCellMarker
    tableRow = $targetRow
    tableColumn = $targetColumn
    originalExportSha256Unchanged = $finalInputSha -eq $report.inputSha256
    editedCopySha256 = $editableSha
  }
  $report.status = 'complete'
  Write-Stage 'verification-complete'
} catch {
  $report.error = $_.Exception.Message
  if ($_.InvocationInfo.PositionMessage) { $report.error += ' ' + $_.InvocationInfo.PositionMessage.Trim() }
  try { Write-Stage ('failed: ' + $report.error) } catch { }
} finally {
  if ($probeDocument) {
    try { $probeDocument.Close(0) } catch { if (-not $report.error) { $report.error = "Probe document close failed: $($_.Exception.Message)" } }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument) } catch { }
    $probeDocument = $null
  }
  if ($document) {
    try { $document.Close(0) } catch { if (-not $report.error) { $report.error = "Document close failed: $($_.Exception.Message)" } }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) } catch { }
    $document = $null
  }
  if ($word -and $ownedWordProcess) {
    try { Write-Stage 'word-quit-started' } catch { }
    try { $word.Quit() } catch { if (-not $report.error) { $report.error = "Word quit failed: $($_.Exception.Message)" } }
    try { Write-Stage 'word-quit-returned' } catch { }
  }
  if ($word) {
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) } catch { }
    $word = $null
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
  if ($ownedWordProcess -and $wordProcessId -gt 0) {
    $exitDeadline = [DateTime]::UtcNow.AddSeconds(25)
    do {
      $leftover = Get-Process -Id $wordProcessId -ErrorAction SilentlyContinue
      if (-not $leftover) { break }
      Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $exitDeadline)
    $leftover = Get-Process -Id $wordProcessId -ErrorAction SilentlyContinue
    if ($leftover) {
      $sameIdentity = $leftover.Path -and $leftover.Path.Equals($wordProcessPath, [StringComparison]::OrdinalIgnoreCase) -and $leftover.StartTime.ToUniversalTime().ToString('o') -eq $wordProcessStart
      if ($sameIdentity) {
        try { Stop-Process -Id $wordProcessId -ErrorAction Stop } catch { if (-not $report.error) { $report.error = "Owned Word process cleanup failed: $($_.Exception.Message)" } }
      } elseif (-not $report.error) {
        $report.error = 'The original Word process identity changed during cleanup; no other process was stopped.'
      }
    }
    $report.processExited = -not (Get-Process -Id $wordProcessId -ErrorAction SilentlyContinue)
    if (-not $report.processExited -and -not $report.error) { $report.error = 'The task-owned Word process did not exit after cleanup.' }
  } elseif ($wordProcessId -gt 0) {
    $report.processExited = $null
  }
  if ($report.status -eq 'complete' -and $report.error) { $report.status = 'failed' }
  try { Write-Stage ('finished: ' + $report.status) } catch { }
  $json = $report | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
}

if ($report.status -ne 'complete') {
  [Console]::Error.WriteLine($report.error)
  exit 1
}
Write-Output ($report | ConvertTo-Json -Compress -Depth 8)
