param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [ValidateSet('word', 'powerpoint')]
  [string]$OfficeHost = 'word'
)

$ErrorActionPreference = 'Stop'
$application = $null
$document = $null
$slide = $null
$shape = $null
function Invoke-OfficeRetry([scriptblock]$Operation) {
  for ($attempt = 1; $attempt -le 20; $attempt++) {
    try {
      return & $Operation
    } catch [System.Runtime.InteropServices.COMException] {
      if ($_.Exception.HResult -ne -2147418111 -or $attempt -eq 20) {
        throw
      }
      Start-Sleep -Milliseconds 250
    }
  }
}
function Save-OlePayload([string]$DocumentPath, [string]$EntryName, [string]$PayloadPath) {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $stream = [System.IO.File]::Open($DocumentPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
  $archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Read)
  try {
    $entry = $archive.GetEntry($EntryName)
    if ($entry -eq $null) {
      throw "OLE payload not found: $EntryName"
    }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $PayloadPath, $true)
  } finally {
    $archive.Dispose()
    $stream.Dispose()
  }
}
try {
  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
  $OutputDirectory = (Resolve-Path $OutputDirectory).Path
  $extension = if ($OfficeHost -eq 'word') { 'docx' } else { 'pptx' }
  $entryName = if ($OfficeHost -eq 'word') { 'word/embeddings/oleObject1.bin' } else { 'ppt/embeddings/oleObject1.bin' }
  $documentPath = Join-Path $OutputDirectory "styled-$OfficeHost.$extension"
  $beforePayload = Join-Path $OutputDirectory "styled-$OfficeHost-before.bin"
  $afterPayload = Join-Path $OutputDirectory "styled-$OfficeHost-after.bin"
  $readyPath = Join-Path $OutputDirectory "styled-$OfficeHost.ready"
  if ($OfficeHost -eq 'word') {
    Write-Output 'Word stage: native clipboard paste'
    $helper = Join-Path $OutputDirectory '..\..\resources\office\MolDesign.Office.exe'
    $requestPath = Join-Path $OutputDirectory 'styled-word-paste-request.json'
    $requestJson = @{DocumentPath = $documentPath} | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($requestPath, $requestJson, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
    & $helper paste-word $requestPath
    if ($LASTEXITCODE -ne 0) { throw 'Word native clipboard paste failed' }
    $application = New-Object -ComObject Word.Application
    $application.Visible = $false
    $application.DisplayAlerts = 0
    $document = $application.Documents.Open($documentPath)
    Write-Output 'Word stage: document opened'
    $shape = $document.InlineShapes.Item(1)
  } else {
    $application = New-Object -ComObject PowerPoint.Application
    $application.Visible = -1
    $application.DisplayAlerts = 1
    $document = $application.Presentations.Add()
    $slide = $document.Slides.Add(1, 12)
    [void](Invoke-OfficeRetry { $slide.Shapes.Paste() })
    $shape = $slide.Shapes.Item(1)
  }
  $width = Invoke-OfficeRetry { $shape.Width }
  $height = Invoke-OfficeRetry { $shape.Height }
  Write-Output "$OfficeHost stage: dimensions $width x $height"
  if ($OfficeHost -ne 'word') {
    Invoke-OfficeRetry { $document.SaveAs($documentPath) }
  }
  Write-Output "$OfficeHost stage: document saved"
  Save-OlePayload $documentPath $entryName $beforePayload
  Write-Output "$OfficeHost stage: DoVerb"
  Invoke-OfficeRetry { $shape.OLEFormat.DoVerb() }
  Write-Output "$OfficeHost stage: DoVerb returned"
  $ready = $false
  for ($attempt = 0; $attempt -lt 360 -and -not $ready; $attempt++) {
    $ready = Test-Path $readyPath
    if (-not $ready) { Start-Sleep -Milliseconds 250 }
  }
  if (-not $ready) { throw 'Timed out waiting for the OLE editor to close' }
  Invoke-OfficeRetry { $document.Save() }
  $afterWidth = Invoke-OfficeRetry { $shape.Width }
  $afterHeight = Invoke-OfficeRetry { $shape.Height }
  Save-OlePayload $documentPath $entryName $afterPayload
  $resultJson = @{
    DocumentPath = $documentPath
    BeforePayload = $beforePayload
    AfterPayload = $afterPayload
    Width = $width
    Height = $height
    AfterWidth = $afterWidth
    AfterHeight = $afterHeight
  } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText((Join-Path $OutputDirectory "styled-$OfficeHost-result.json"), $resultJson, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
  Write-Output "PASS: $OfficeHost style roundtrip"
} finally {
  if ($shape -ne $null) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shape) }
  if ($slide -ne $null) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($slide) }
  if ($document -ne $null) {
    if ($OfficeHost -eq 'word') { $document.Close($false) } else { $document.Saved = $true; $document.Close() }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  }
  if ($application -ne $null) {
    $application.Quit()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($application)
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
