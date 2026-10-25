param(
  [Parameter(Mandatory = $true)][string]$Docx,
  [Parameter(Mandatory = $true)][string]$OutputDocx,
  [Parameter(Mandatory = $true)][string]$AreaRoot,
  [Parameter(Mandatory = $true)][string]$ReportPath
)

$ErrorActionPreference = 'Stop'
$word = $null
$probeDocument = $null
$document = $null
$wordPid = 0
$wordStart = $null
$wordPath = $null
$ownedWord = $false
$report = [ordered]@{
  status = 'failed'
  input = $null
  inputSha256Before = $null
  inputSha256After = $null
  output = $null
  outputSha256 = $null
  wordVersion = $null
  wordProcessId = $null
  wordProcessStartTime = $null
  wordProcessPath = $null
  wordProcessExited = $null
  originalCommentCount = $null
  commentCountAfterReopen = $null
  bookmarkCountBefore = $null
  bookmarkCountAfter = $null
  baselineManifestSha256 = $null
  outputManifestSha256 = $null
  comments = @()
  packageCommentParts = @()
  supportedThreadParts = @()
  unsupportedExtensions = @()
  threadStateRecords = @()
  error = $null
  errorDetails = $null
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
  try { return ([BitConverter]::ToString($algorithm.ComputeHash([IO.File]::ReadAllBytes($Path)))).Replace('-', '').ToLowerInvariant() }
  finally { $algorithm.Dispose() }
}

function Get-XmlPart([IO.Compression.ZipArchive]$Archive, [string]$Name) {
  $entry = $Archive.GetEntry($Name)
  if (-not $entry) { return $null }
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
      return ,$xml
    } finally { $reader.Dispose() }
  } finally { $stream.Dispose() }
}

function Get-WordNamespaces([Xml.XmlDocument]$Xml) {
  $manager = [Xml.XmlNamespaceManager]::new($Xml.NameTable)
  $manager.AddNamespace('w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
  $manager.AddNamespace('w14', 'http://schemas.microsoft.com/office/word/2010/wordml')
  $manager.AddNamespace('w15', 'http://schemas.microsoft.com/office/word/2012/wordml')
  return ,$manager
}

function Get-DocxFacts([string]$Path) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::OpenRead($Path)
  try {
    $documentXml = Get-XmlPart $archive 'word/document.xml'
    if (-not $documentXml) { throw 'DOCX is missing word/document.xml.' }
    $docNs = Get-WordNamespaces $documentXml
    $bookmarkStarts = @($documentXml.SelectNodes('//w:bookmarkStart[starts-with(@w:name,"sestina_n_")]', $docNs))
    $bookmarkEnds = @($documentXml.SelectNodes('//w:bookmarkEnd', $docNs))
    $bookmarks = foreach ($start in $bookmarkStarts) {
      $id = $start.GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      $name = $start.GetAttribute('name', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      [PSCustomObject]@{ name = $name; id = $id; endCount = @($bookmarkEnds | Where-Object { $_.GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main') -eq $id }).Count }
    }
    $customXml = Get-XmlPart $archive 'docProps/custom.xml'
    if (-not $customXml) { throw 'DOCX is missing the Sestina locator manifest.' }
    $customNs = [Xml.XmlNamespaceManager]::new($customXml.NameTable)
    $customNs.AddNamespace('cp', 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties')
    $property = $customXml.SelectSingleNode('/cp:Properties/cp:property[@name="SestinaReflowManifest"]', $customNs)
    if (-not $property) { throw 'DOCX is missing SestinaReflowManifest.' }
    $manifest = $property.InnerText | ConvertFrom-Json
    $commentsXml = Get-XmlPart $archive 'word/comments.xml'
    $comments = @()
    if ($commentsXml) {
      $commentNs = Get-WordNamespaces $commentsXml
      $comments = @($commentsXml.SelectNodes('//w:comment', $commentNs))
    }
    $parts = @($archive.Entries | Where-Object { $_.FullName -match '^word/comments[^/]*\.xml$' } | ForEach-Object FullName | Sort-Object)
    return [PSCustomObject]@{
      manifest = $manifest
      manifestXml = $property.InnerText
      manifestSha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($property.InnerText))).ToLowerInvariant()
      bookmarks = @($bookmarks)
      duplicateNames = @($bookmarks | Group-Object name | Where-Object Count -gt 1 | ForEach-Object Name)
      unpairedNames = @($bookmarks | Where-Object endCount -ne 1 | ForEach-Object name)
      commentCount = $comments.Count
      commentParts = $parts
    }
  } finally { $archive.Dispose() }
}

function Set-DispatchProperty([object]$Target, [string]$Name, [object]$Value) {
  [void]$Target.GetType().InvokeMember($Name, [Reflection.BindingFlags]::SetProperty, $null, $Target, @($Value))
}

function Open-WordCommentDocument([object]$Documents, [string]$Path, [bool]$ReadOnly) {
  # Use the Word IDispatch call with every optional slot set, matching the
  # existing Word reflow acceptance driver and avoiding binder-dependent opens.
  $missing = [Type]::Missing
  $args = [object[]]::new(16)
  $args[0] = $Path
  $args[1] = $false
  $args[2] = $ReadOnly
  $args[3] = $false
  $args[4] = $missing
  $args[5] = $missing
  $args[6] = $false
  $args[7] = $missing
  $args[8] = $missing
  $args[9] = $missing
  $args[10] = $missing
  $args[11] = $true
  $args[12] = $false
  $args[13] = $missing
  $args[14] = $true
  $args[15] = $missing
  $flags = [Reflection.BindingFlags]::InvokeMethod -bor [Reflection.BindingFlags]::Public -bor [Reflection.BindingFlags]::Instance
  return $Documents.GetType().InvokeMember('Open', $flags, $null, $Documents, $args)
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
          $result += [PSCustomObject]@{ name = $name; text = $trimmed; inTable = $inTable; row = $row; column = $column; start = [int]$range.Start; end = [int]$range.End }
        } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($range) }
      } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmark) }
    }
  } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($bookmarks) }
  return @($result | Sort-Object start, name)
}

function Get-Quote([string]$Text) {
  if ($Text.Length -lt 20) { return $null }
  # Word extends a comment selection that ends at a paragraph mark or cell
  # terminator through that structure boundary. Keep at least two source
  # characters after a body selection so the range remains inside its Sestina
  # bookmark; the table path below applies the same rule to cell text.
  $end = [Math]::Min(78, $Text.Length - 2)
  if ($end -lt $Text.Length) {
    $space = $Text.LastIndexOf(' ', $end - 1, $end)
    if ($space -ge 24) { $end = $space }
  }
  if ($end -gt 0 -and $end -lt $Text.Length) {
    $left = [int]$Text[$end - 1]
    $right = [int]$Text[$end]
    if ($left -ge 0xd800 -and $left -le 0xdbff -and $right -ge 0xdc00 -and $right -le 0xdfff) { $end-- }
  }
  $quote = $Text.Substring(0, $end).TrimEnd()
  if ($quote.Length -lt 20) { return $null }
  return $quote
}

function Add-ExactComment([object]$TargetDocument, [object]$Candidate, [string]$Quote, [string]$CommentText) {
  $firstIndex = $Candidate.text.IndexOf($Quote, [StringComparison]::Ordinal)
  if ($firstIndex -lt 0 -or $Candidate.text.IndexOf($Quote, $firstIndex + 1, [StringComparison]::Ordinal) -ge 0) {
    throw "The selected comment quote is not unique within bookmark $($Candidate.name)."
  }
  $scope = $TargetDocument.Range([int]$Candidate.start + $firstIndex, [int]$Candidate.start + $firstIndex + $Quote.Length)
  try {
    if ([string]$scope.Text -cne $Quote) { throw "Word did not return the exact selected range for $($Candidate.name)." }
    $comments = $TargetDocument.Comments
    try { $comment = $comments.Add($scope, $CommentText) }
    finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comments) }
    try {
      return [PSCustomObject]@{
        bookmark = $Candidate.name
        quote = $Quote
        commentText = $CommentText
        wordScopeAfterAdd = [string]$comment.Scope.Text
      }
    } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comment) }
  } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($scope) }
}

function Get-CommentBody([Xml.XmlElement]$Comment, [Xml.XmlNamespaceManager]$Namespaces) {
  $paragraphs = @()
  foreach ($paragraph in $Comment.SelectNodes('.//w:p', $Namespaces)) {
    $parts = [Text.StringBuilder]::new()
    foreach ($node in $paragraph.SelectNodes('.//w:t | .//w:tab | .//w:br | .//w:cr', $Namespaces)) {
      if ($node.LocalName -eq 't') { [void]$parts.Append($node.InnerText) }
      elseif ($node.LocalName -eq 'tab') { [void]$parts.Append("`t") }
      else { [void]$parts.Append("`n") }
    }
    $paragraphs += $parts.ToString()
  }
  return $paragraphs -join "`n"
}

function Get-RangeTextFromXml([Xml.XmlDocument]$DocumentXml, [Xml.XmlNamespaceManager]$Namespaces, [Xml.XmlElement]$Start, [Xml.XmlElement]$End) {
  $elements = @($DocumentXml.SelectNodes('//*'))
  $startIndex = -1
  $endIndex = -1
  for ($index = 0; $index -lt $elements.Count; $index++) {
    if ([object]::ReferenceEquals($elements[$index], $Start)) { $startIndex = $index }
    if ([object]::ReferenceEquals($elements[$index], $End)) { $endIndex = $index }
  }
  if ($startIndex -lt 0 -or $endIndex -le $startIndex) { throw 'Word comment range markers are missing or out of order.' }
  $parts = [Text.StringBuilder]::new()
  for ($index = $startIndex + 1; $index -lt $endIndex; $index++) {
    $element = $elements[$index]
    if ($element.NamespaceURI -eq 'http://schemas.openxmlformats.org/wordprocessingml/2006/main') {
      if ($element.LocalName -eq 't') { [void]$parts.Append($element.InnerText) }
      elseif ($element.LocalName -eq 'tab') { [void]$parts.Append("`t") }
      elseif ($element.LocalName -eq 'br' -or $element.LocalName -eq 'cr') { [void]$parts.Append("`n") }
    }
  }
  return [PSCustomObject]@{ text = $parts.ToString(); startIndex = $startIndex; endIndex = $endIndex; elements = $elements }
}

function Get-OutputCommentFacts([string]$Path, [object[]]$Expected) {
  $archive = [IO.Compression.ZipFile]::OpenRead($Path)
  try {
    $commentsXml = Get-XmlPart $archive 'word/comments.xml'
    $documentXml = Get-XmlPart $archive 'word/document.xml'
    $relsXml = Get-XmlPart $archive 'word/_rels/document.xml.rels'
    if (-not $commentsXml -or -not $documentXml -or -not $relsXml) { throw 'Word output is missing the comments, document, or relationship part.' }
    $namespaces = Get-WordNamespaces $commentsXml
    $documentNamespaces = Get-WordNamespaces $documentXml
    $relationshipsNamespaces = [Xml.XmlNamespaceManager]::new($relsXml.NameTable)
    $relationshipsNamespaces.AddNamespace('r', 'http://schemas.openxmlformats.org/package/2006/relationships')
    $commentRows = @($commentsXml.SelectNodes('//w:comment', $namespaces))
    $relationshipRows = @($relsXml.SelectNodes('/r:Relationships/r:Relationship', $relationshipsNamespaces) | Where-Object { $_.GetAttribute('Type') -eq 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments' })
    if ($relationshipRows.Count -ne 1 -or $relationshipRows[0].GetAttribute('TargetMode') -eq 'External') { throw 'Word comments part does not have exactly one internal document relationship.' }
    if ($commentRows.Count -ne $Expected.Count) { throw "Word saved $($commentRows.Count) comment bodies; expected $($Expected.Count)." }
    $records = @()
    foreach ($expectedRecord in $Expected) {
      $commentMatches = @($commentRows | Where-Object { (Get-CommentBody $_ $namespaces) -ceq $expectedRecord.commentText })
      if ($commentMatches.Count -ne 1) { throw "Word did not preserve one full comment body: $($expectedRecord.commentText)" }
      $comment = $commentMatches[0]
      $id = $comment.GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      $starts = @($documentXml.SelectNodes("//w:commentRangeStart[@w:id='$id']", $documentNamespaces))
      $ends = @($documentXml.SelectNodes("//w:commentRangeEnd[@w:id='$id']", $documentNamespaces))
      $references = @($documentXml.SelectNodes("//w:commentReference[@w:id='$id']", $documentNamespaces))
      if ($starts.Count -ne 1 -or $ends.Count -ne 1 -or $references.Count -ne 1) { throw "Word did not preserve one complete start/end/reference set for comment $id." }
      $bookmarkStarts = @($documentXml.SelectNodes("//w:bookmarkStart[@w:name='$($expectedRecord.bookmark)']", $documentNamespaces))
      if ($bookmarkStarts.Count -ne 1) { throw "Word did not preserve exactly one target bookmark: $($expectedRecord.bookmark)" }
      $bookmarkId = $bookmarkStarts[0].GetAttribute('id', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
      $bookmarkEnds = @($documentXml.SelectNodes("//w:bookmarkEnd[@w:id='$bookmarkId']", $documentNamespaces))
      if ($bookmarkEnds.Count -ne 1) { throw "Word did not preserve the target bookmark end: $($expectedRecord.bookmark)" }
      $rangeFacts = Get-RangeTextFromXml $documentXml $documentNamespaces $starts[0] $ends[0]
      $elements = $rangeFacts.elements
      $bookmarkStartIndex = -1
      $bookmarkEndIndex = -1
      for ($index = 0; $index -lt $elements.Count; $index++) {
        if ([object]::ReferenceEquals($elements[$index], $bookmarkStarts[0])) { $bookmarkStartIndex = $index }
        if ([object]::ReferenceEquals($elements[$index], $bookmarkEnds[0])) { $bookmarkEndIndex = $index }
      }
      if (-not ($bookmarkStartIndex -lt $rangeFacts.startIndex -and $rangeFacts.startIndex -lt $rangeFacts.endIndex -and $rangeFacts.endIndex -lt $bookmarkEndIndex)) {
        throw "Word comment range escaped its target bookmark: $($expectedRecord.bookmark)"
      }
      if ($rangeFacts.text -cne $expectedRecord.quote) { throw "Word package range text differs from its exact quote for comment $id." }
      $records += [PSCustomObject]@{
        kind = $expectedRecord.kind
        commentId = $id
        part = 'word/comments.xml'
        body = Get-CommentBody $comment $namespaces
        quote = $rangeFacts.text
        bookmark = $expectedRecord.bookmark
        sectionId = $expectedRecord.sectionId
        blockId = $expectedRecord.blockId
        nodeId = $expectedRecord.nodeId
        reportedAuthor = $comment.GetAttribute('author', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
        reportedInitials = $comment.GetAttribute('initials', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
        reportedDate = $comment.GetAttribute('date', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
        rangeStartCount = $starts.Count
        rangeEndCount = $ends.Count
        commentReferenceCount = $references.Count
        uniqueVerifiedBookmark = $true
      }
    }
    $packageParts = @($archive.Entries | Where-Object { $_.FullName -match '^word/comments[^/]*\.xml$' } | ForEach-Object FullName | Sort-Object)
    $supportedThreadParts = @($packageParts | Where-Object { $_ -match '^word/commentsExtended(?:\d*)\.xml$' })
    $unsupportedExtensions = @($packageParts | Where-Object { $_ -match '^word/comments(?:Ids|Extensible)(?:\d*)\.xml$' })
    $threadRecords = @()
    foreach ($threadPart in $supportedThreadParts) {
      $threadXml = Get-XmlPart $archive $threadPart
      $threadNamespaces = [Xml.XmlNamespaceManager]::new($threadXml.NameTable)
      $threadNamespaces.AddNamespace('w15', 'http://schemas.microsoft.com/office/word/2012/wordml')
      foreach ($thread in $threadXml.SelectNodes('//w15:commentEx', $threadNamespaces)) {
        $threadRecords += [PSCustomObject]@{
          part = $threadPart
          paraId = $thread.GetAttribute('paraId', 'http://schemas.microsoft.com/office/word/2012/wordml')
          parentParaId = $thread.GetAttribute('paraIdParent', 'http://schemas.microsoft.com/office/word/2012/wordml')
          done = $thread.GetAttribute('done', 'http://schemas.microsoft.com/office/word/2012/wordml')
          doneDefaultWhenAbsent = $true
        }
      }
    }
    return [PSCustomObject]@{ comments = $records; commentCount = $commentRows.Count; parts = $packageParts; supportedThreadParts = $supportedThreadParts; unsupportedExtensions = $unsupportedExtensions; threadStateRecords = $threadRecords }
  } finally { $archive.Dispose() }
}

try {
  $area = [IO.Path]::GetFullPath($AreaRoot)
  $inputPath = Assert-InArea $Docx $area
  $outputPath = Assert-InArea $OutputDocx $area
  $reportPath = Assert-InArea $ReportPath $area
  if (-not (Test-Path -LiteralPath $inputPath -PathType Leaf)) { throw "Input DOCX does not exist: $inputPath" }
  if (Test-Path -LiteralPath $outputPath) { throw "Refusing to overwrite an existing commented DOCX: $outputPath" }
  $report.input = $inputPath
  $report.output = $outputPath
  $report.inputSha256Before = Get-Sha256 $inputPath
  $before = Get-DocxFacts $inputPath
  if ($before.commentCount -ne 0) { throw 'The selected synthetic baseline already contains comment bodies; refusing to modify it.' }
  if ($before.duplicateNames.Count -gt 0 -or $before.unpairedNames.Count -gt 0) { throw 'The selected baseline has duplicate or unpaired Sestina bookmarks.' }
  if ($before.bookmarks.Count -lt 3) { throw 'The selected baseline has too few verified Sestina bookmarks.' }
  if ($before.manifest.format -ne 'sestina-manuscript-docx-reflow' -or $before.manifest.schemaVersion -ne '1.0.0') { throw 'The selected baseline has an unsupported reflow manifest.' }
  $report.originalCommentCount = $before.commentCount
  $report.bookmarkCountBefore = $before.bookmarks.Count
  $report.baselineManifestSha256 = $before.manifestSha256
  $priorWordPids = @((Get-Process -Name WINWORD -ErrorAction SilentlyContinue | ForEach-Object Id))
  Copy-Item -LiteralPath $inputPath -Destination $outputPath

  $wordProgramId = [Type]::GetTypeFromProgID('Word.Application')
  if (-not $wordProgramId) { throw 'Word.Application ProgID is not registered.' }
  $word = [Activator]::CreateInstance($wordProgramId)
  Set-DispatchProperty $word 'Visible' $true
  Set-DispatchProperty $word 'DisplayAlerts' 0
  Set-DispatchProperty $word 'AutomationSecurity' 3
  $probeDocument = $word.Documents.Add()
  $windowHandle = [IntPtr]$probeDocument.ActiveWindow.Hwnd
  if ($windowHandle -eq [IntPtr]::Zero) { throw 'Word did not expose a window handle for its isolated acceptance instance.' }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SestinaWordCommentProcess {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
'@
  [uint32]$identifiedPid = 0
  [void][SestinaWordCommentProcess]::GetWindowThreadProcessId($windowHandle, [ref]$identifiedPid)
  if ($identifiedPid -eq 0 -or $priorWordPids -contains [int]$identifiedPid) { throw 'The Word instance was not isolated from existing Word processes.' }
  $wordPid = [int]$identifiedPid
  $process = Get-Process -Id $wordPid -ErrorAction Stop
  $wordStart = $process.StartTime.ToUniversalTime().ToString('o')
  $wordPath = $process.Path
  if ([IO.Path]::GetFileName($wordPath) -ine 'WINWORD.EXE') { throw "The new process is not Microsoft Word: $wordPath" }
  $ownedWord = $true
  $report.wordVersion = [string]$word.Version
  $report.wordProcessId = $wordPid
  $report.wordProcessStartTime = $wordStart
  $report.wordProcessPath = $wordPath
  [void]$probeDocument.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument)
  $probeDocument = $null

  $documents = $word.Documents
  try { $document = Open-WordCommentDocument $documents $outputPath $false }
  finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($documents) }
  if ($document.ReadOnly) { throw 'Word opened the task copy read-only.' }
  $candidateRows = @(Get-BookmarkCandidates $document)
  $anchorByName = @{}
  foreach ($anchor in $before.manifest.anchors) { $anchorByName[[string]$anchor.bookmark] = $anchor }
  $bodyCandidates = @($candidateRows | Where-Object {
      $anchor = $anchorByName[[string]$_.name]
      $anchor -and $anchor.role -eq 'author' -and $anchor.nodeKind -eq 'paragraph' -and -not $_.inTable -and $_.text.Length -ge 30
    })
  if ($bodyCandidates.Count -lt 2) { throw 'The synthetic baseline needs two author body paragraphs to test a body comment and a separate evidence request.' }
  $firstBody = $bodyCandidates[0]
  $firstBlockId = [string]$anchorByName[[string]$firstBody.name].blockId
  $evidenceBody = $bodyCandidates | Where-Object { $_.name -ne $firstBody.name -and [string]$anchorByName[[string]$_.name].blockId -ne $firstBlockId -and $_.text -match '(?i)(result|estimate|sample|participant|observ|mean|effect|evidence|run|source)' } | Select-Object -First 1
  if (-not $evidenceBody) { $evidenceBody = $bodyCandidates | Where-Object { $_.name -ne $firstBody.name -and [string]$anchorByName[[string]$_.name].blockId -ne $firstBlockId } | Select-Object -First 1 }
  if (-not $evidenceBody) { $evidenceBody = $bodyCandidates | Where-Object { $_.name -ne $firstBody.name } | Select-Object -First 1 }
  $bodyQuote = Get-Quote $firstBody.text
  $evidenceQuote = Get-Quote $evidenceBody.text
  if (-not $bodyQuote -or -not $evidenceQuote) { throw 'Word could not select exact body text for both comment targets.' }
  $tableCandidates = @($candidateRows | Where-Object {
      $anchor = $anchorByName[[string]$_.name]
      $anchor -and $anchor.role -eq 'author' -and $anchor.nodeKind -eq 'table_cell' -and $_.inTable -and $_.row -gt 1 -and $_.column -gt 0 -and $_.text.Length -ge 2 -and $_.text -match '^[-+]?\d+(?:\.\d+)?$'
    })
  if (-not $tableCandidates.Count) { throw 'The baseline contains no supported ordinary numeric table cell for a comment.' }
  $tableCell = $tableCandidates | Where-Object text -eq '3.5' | Select-Object -First 1
  if (-not $tableCell) { $tableCell = $tableCandidates[0] }
  $tableCellText = [string]$tableCell.text
  $tableQuote = $tableCellText.Substring(0, $tableCellText.Length - 1)
  $bodyAnchor = $anchorByName[[string]$firstBody.name]
  $evidenceAnchor = $anchorByName[[string]$evidenceBody.name]
  $tableAnchor = $anchorByName[[string]$tableCell.name]
  $definitions = @(
    [PSCustomObject]@{ kind = 'body'; candidate = $firstBody; anchor = $bodyAnchor; quote = $bodyQuote; commentText = 'Could you clarify the basis for this statement and cite the corresponding approved result?' },
    [PSCustomObject]@{ kind = 'table_cell'; candidate = $tableCell; anchor = $tableAnchor; quote = $tableQuote; commentText = "Please confirm that the full cell value $tableCellText is from the approved run and that the table label and unit match." },
    [PSCustomObject]@{ kind = 'deferred_evidence_request'; candidate = $evidenceBody; anchor = $evidenceAnchor; quote = $evidenceQuote; commentText = 'Please provide the source or run supporting this claim; I suggest deferring this change until that evidence is available.' }
  )
  $expected = @()
  foreach ($definition in $definitions) {
    $record = Add-ExactComment $document $definition.candidate $definition.quote $definition.commentText
    $expected += [PSCustomObject]@{
      kind = $definition.kind
      bookmark = $definition.candidate.name
      sectionId = [string]$definition.anchor.sectionId
      blockId = [string]$definition.anchor.blockId
      nodeId = [string]$definition.anchor.nodeId
      quote = $definition.quote
      commentText = $definition.commentText
      wordScopeAfterAdd = $record.wordScopeAfterAdd
    }
    if ($record.wordScopeAfterAdd -cne $definition.quote) { throw "Word's own comment scope differs from the requested text for $($definition.kind)." }
  }
  $document.Save()
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null

  $documents = $word.Documents
  try { $document = Open-WordCommentDocument $documents $outputPath $true }
  finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($documents) }
  if (-not $document.ReadOnly) { throw 'Word did not reopen the commented copy read-only for verification.' }
  if ([int]$document.Comments.Count -ne 3) { throw "Word reopened with $($document.Comments.Count) comments instead of 3." }
  $reopened = @()
  $comments = $document.Comments
  try {
    for ($index = 1; $index -le $comments.Count; $index++) {
      $comment = $comments.Item($index)
      try {
        $commentRange = $comment.Range
        $scope = $comment.Scope
        try {
          $reopened += [PSCustomObject]@{
            body = ([string]$commentRange.Text).TrimEnd([char]13, [char]7)
            quote = [string]$scope.Text
            author = [string]$comment.Author
            initials = [string]$comment.Initial
            date = ([DateTime]$comment.Date).ToString('o')
          }
        } finally {
          [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($commentRange)
          [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($scope)
        }
      } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comment) }
    }
  } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comments) }
  foreach ($expectedRecord in $expected) {
    if (-not ($reopened | Where-Object { $_.body -ceq $expectedRecord.commentText -and $_.quote -ceq $expectedRecord.quote })) {
      throw "Word did not reopen the complete comment/range pair for $($expectedRecord.kind)."
    }
  }
  [void]$document.Close(0)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  $document = $null

  $after = Get-DocxFacts $outputPath
  if ($after.commentCount -ne 3) { throw 'The persisted comments part does not contain exactly three comments.' }
  if ($after.duplicateNames.Count -gt 0 -or $after.unpairedNames.Count -gt 0) { throw 'Word changed or damaged the stable Sestina bookmarks.' }
  $lost = @($before.bookmarks.name | Where-Object { $after.bookmarks.name -notcontains $_ })
  if ($lost.Count -gt 0 -or $after.bookmarks.Count -ne $before.bookmarks.Count) { throw 'Word did not preserve the full baseline locator set.' }
  if ($after.manifestSha256 -ne $before.manifestSha256) { throw 'Word changed the original Sestina reflow manifest.' }
  $xmlFacts = Get-OutputCommentFacts $outputPath $expected
  $report.comments = $xmlFacts.comments
  $report.commentCountAfterReopen = $xmlFacts.commentCount
  $report.packageCommentParts = $xmlFacts.parts
  $report.supportedThreadParts = $xmlFacts.supportedThreadParts
  $report.unsupportedExtensions = $xmlFacts.unsupportedExtensions
  $report.threadStateRecords = $xmlFacts.threadStateRecords
  $report.bookmarkCountAfter = $after.bookmarks.Count
  $report.outputManifestSha256 = $after.manifestSha256
  $report.outputSha256 = Get-Sha256 $outputPath
  $report.inputSha256After = Get-Sha256 $inputPath
  if ($report.inputSha256After -ne $report.inputSha256Before) { throw 'The untouched input baseline changed while creating the Word copy.' }
  $report.status = 'complete'
} catch {
  $report.error = $_.Exception.Message
  $report.errorDetails = $_.ScriptStackTrace
} finally {
  if ($probeDocument) {
    try { [void]$probeDocument.Close(0) } catch { }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($probeDocument) } catch { }
  }
  if ($document) {
    try { [void]$document.Close(0) } catch { if (-not $report.error) { $report.error = "Document close failed: $($_.Exception.Message)" } }
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document) } catch { }
  }
  if ($word -and $ownedWord) {
    try { $word.Quit() } catch { if (-not $report.error) { $report.error = "Word quit failed: $($_.Exception.Message)" } }
  }
  if ($word) {
    try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) } catch { }
    $word = $null
  }
  if ($ownedWord -and $wordPid -gt 0) {
    $process = Get-Process -Id $wordPid -ErrorAction SilentlyContinue
    if ($process) {
      Start-Sleep -Milliseconds 300
      $process.Refresh()
      if (-not $process.HasExited -and $process.Path -and $process.Path.Equals($wordPath, [StringComparison]::OrdinalIgnoreCase) -and $process.StartTime.ToUniversalTime().ToString('o') -eq $wordStart) {
        try { Stop-Process -Id $wordPid -ErrorAction Stop } catch { if (-not $report.error) { $report.error = "Task-owned Word cleanup failed: $($_.Exception.Message)" } }
      }
    }
    $report.wordProcessExited = -not (Get-Process -Id $wordPid -ErrorAction SilentlyContinue)
    if (-not $report.wordProcessExited -and -not $report.error) { $report.error = 'The task-owned Word process did not exit after close.' }
  }
  if ($report.error) { $report.status = 'failed' }
  $json = $report | ConvertTo-Json -Depth 12
  [IO.File]::WriteAllText($reportPath, $json, [Text.UTF8Encoding]::new($false))
}

if ($report.status -ne 'complete') { throw "Word comment acceptance failed: $($report.error)" }
