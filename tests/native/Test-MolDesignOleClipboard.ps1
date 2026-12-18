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
$shapes = $null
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
try {
  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
  $OutputDirectory = (Resolve-Path $OutputDirectory).Path
  if ($OfficeHost -eq 'word') {
    $extension = 'docx'
    $entryName = 'word/embeddings/oleObject1.bin'
  } else {
    $extension = 'pptx'
    $entryName = 'ppt/embeddings/oleObject1.bin'
  }
  $outputPath = Join-Path $OutputDirectory "moldesign-ole-clipboard-$OfficeHost.$extension"
  if ($OfficeHost -eq 'word') {
    $helper = Join-Path $OutputDirectory '..\..\resources\office\MolDesign.Office.exe'
    $requestPath = Join-Path $OutputDirectory 'paste-word-request.json'
    $json = @{DocumentPath = $outputPath} | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($requestPath, $json, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
    & $helper paste-word $requestPath
    if ($LASTEXITCODE -ne 0) {
      throw 'Word clipboard paste/save failed'
    }
    $progId = 'MolDesign.Document.1'
  } else {
    Write-Output 'PowerPoint: creating application and presentation'
    $application = New-Object -ComObject PowerPoint.Application
    $application.DisplayAlerts = 1
    $document = $application.Presentations.Add(0)
    $slide = $document.Slides.Add(1, 12)
    Write-Output 'PowerPoint: pasting clipboard'
    [void](Invoke-OfficeRetry { $slide.Shapes.Paste() })
    Write-Output 'PowerPoint: clipboard paste returned'
    $shapes = $slide.Shapes
    if ($shapes.Count -lt 1) {
      throw "Unexpected PowerPoint OLE shape count: $($shapes.Count)"
    }
    foreach ($candidate in $shapes) {
      Write-Output "PowerPoint shape Type=$($candidate.Type)"
      if ($candidate.Type -eq 7 -and $shape -eq $null) {
        $shape = $candidate
      } else {
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($candidate)
      }
    }
    if ($shape -eq $null) {
      throw 'Embedded OLE object not found in PowerPoint shapes'
    }
    $progId = Invoke-OfficeRetry { $shape.OLEFormat.ProgID }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shape)
    $shape = $null
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shapes)
    $shapes = $null
    Write-Output "PowerPoint: saving $outputPath"
    Invoke-OfficeRetry { $document.SaveAs($outputPath) }
    Write-Output 'PowerPoint: save returned'
    $document = $null
  }
  if ($OfficeHost -eq 'word' -and $progId -ne 'MolDesign.Document.1') {
    throw "Unexpected clipboard ProgID: $progId"
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($outputPath)
  try {
    $entry = $archive.GetEntry($entryName)
    if ($entry -eq $null) {
      throw "OLE payload not found: $entryName"
    }
    $binaryPath = Join-Path $OutputDirectory "$OfficeHost-oleObject.bin"
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $binaryPath, $true)
    Write-Output "PASS: $OfficeHost clipboard ProgID=$progId Document=$outputPath Payload=$binaryPath"
  } finally {
    $archive.Dispose()
  }
} finally {
  if ($shapes -ne $null) {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shapes)
  }
  if ($shape -ne $null) {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shape)
  }
  if ($slide -ne $null) {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($slide)
  }
  if ($document -ne $null) {
    if ($OfficeHost -eq 'word') {
      $document.Close($false)
    } else {
      $document.Saved = $true
      $document.Close()
    }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  }
  if ($application -ne $null) {
    $application.Quit()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($application)
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
