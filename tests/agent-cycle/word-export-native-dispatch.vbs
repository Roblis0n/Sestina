Option Explicit
Dim fso, rootPath, rootPrefix, docxPath, pdfPath, wordApp, candidate, sourceDoc, candidatePath
Dim expectedHwnd, actualHwnd, pages, paragraphs, tables, inlineImages

If WScript.Arguments.Count <> 4 Then WScript.Quit 2
Set fso = CreateObject("Scripting.FileSystemObject")
rootPath = fso.GetAbsolutePathName(WScript.Arguments(2))
If Right(rootPath, 1) <> Chr(92) Then rootPath = rootPath & Chr(92)
rootPrefix = LCase(rootPath)
docxPath = fso.GetAbsolutePathName(WScript.Arguments(0))
pdfPath = fso.GetAbsolutePathName(WScript.Arguments(1))
expectedHwnd = CLng(WScript.Arguments(3))
If Left(LCase(docxPath), Len(rootPrefix)) <> rootPrefix Or Left(LCase(pdfPath), Len(rootPrefix)) <> rootPrefix Then WScript.Quit 3
If Not fso.FileExists(docxPath) Or fso.FileExists(pdfPath) Then WScript.Quit 4

On Error Resume Next
Set wordApp = GetObject(, "Word.Application")
If Err.Number <> 0 Then
  WScript.Echo "attach-existing-word-failed " & Err.Number & " " & Err.Description
  WScript.Quit 5
End If
On Error GoTo 0
WScript.Echo "attached-existing-word"
Set sourceDoc = Nothing
For Each candidate In wordApp.Documents
  candidatePath = fso.GetAbsolutePathName(candidate.FullName)
  If StrComp(candidatePath, docxPath, vbTextCompare) = 0 Then
    Set sourceDoc = candidate
    Exit For
  End If
Next
If sourceDoc Is Nothing Then
  WScript.Echo "source-docx-not-open"
  WScript.Quit 6
End If
actualHwnd = CLng(sourceDoc.ActiveWindow.Hwnd)
If actualHwnd <> expectedHwnd Then
  WScript.Echo "unexpected-source-window-hwnd=" & actualHwnd
  WScript.Quit 7
End If
WScript.Echo "matched-source-docx-hwnd=" & actualHwnd

sourceDoc.Repaginate
pages = sourceDoc.ComputeStatistics(2)
paragraphs = sourceDoc.Paragraphs.Count
tables = sourceDoc.Tables.Count
inlineImages = sourceDoc.InlineShapes.Count
If pages < 1 Then
  WScript.Echo "word-reported-no-pages"
  WScript.Quit 8
End If
WScript.Echo "word-pages=" & pages
WScript.Echo "word-paragraphs=" & paragraphs
WScript.Echo "word-tables=" & tables
WScript.Echo "word-inline-images=" & inlineImages

On Error Resume Next
Err.Clear
WScript.Echo "before-exportasfixedformat"
sourceDoc.ExportAsFixedFormat pdfPath, 17, False, 0, 0, 1, 1, 0, True, True, 0, True, True, False
If Err.Number <> 0 Then
  WScript.Echo "export-failed " & Err.Number & " " & Err.Description
  WScript.Quit 9
End If
On Error GoTo 0
If Not fso.FileExists(pdfPath) Then
  WScript.Echo "pdf-missing-after-export"
  WScript.Quit 10
End If
If fso.GetFile(pdfPath).Size < 1 Then
  WScript.Echo "pdf-empty-after-export"
  WScript.Quit 11
End If
WScript.Echo "exported bytes=" & fso.GetFile(pdfPath).Size
Set sourceDoc = Nothing
Set wordApp = Nothing
