param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [ValidateSet('word', 'powerpoint')]
  [string]$OfficeHost = 'word'
)

$ErrorActionPreference = 'Stop'
$application = $null
$document = $null
$shape = $null
$slide = $null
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
function Invoke-OfficeObjectCreation([scriptblock]$Operation) {
  for ($attempt = 1; $attempt -le 20; $attempt++) {
    $result = Invoke-OfficeRetry $Operation
    if ($result -ne $null) {
      return $result
    }
    Start-Sleep -Milliseconds 250
  }
  throw 'Office returned a null OLE object repeatedly'
}
try {
  New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
  $outputPath = Join-Path $OutputDirectory "moldesign-ole-$OfficeHost.$([guid]::NewGuid().ToString('N'))"
  if ($OfficeHost -eq 'word') {
    $outputPath += '.docx'
    $application = New-Object -ComObject Word.Application
    $application.Visible = $false
    $application.DisplayAlerts = 0
    $document = $application.Documents.Add()
    $shape = Invoke-OfficeObjectCreation { $document.InlineShapes.AddOLEObject('MolDesign.Document.1') }
    $progId = Invoke-OfficeRetry { $shape.OLEFormat.ProgID }
  } else {
    $outputPath += '.pptx'
    $application = New-Object -ComObject PowerPoint.Application
    $application.Visible = -1
    $application.DisplayAlerts = 1
    $document = $application.Presentations.Add()
    $slide = $document.Slides.Add(1, 12)
    $shape = Invoke-OfficeObjectCreation { $slide.Shapes.AddOLEObject(40, 40, 180, 120, 'MolDesign.Document.1') }
    $progId = Invoke-OfficeRetry { $shape.OLEFormat.ProgID }
  }

  if ($progId -ne 'MolDesign.Document.1') {
    throw "Unexpected ProgID: $progId"
  }
  $timer = [Diagnostics.Stopwatch]::StartNew()
  Invoke-OfficeRetry { $shape.OLEFormat.DoVerb() }
  $timer.Stop()
  if ($timer.Elapsed.TotalSeconds -gt 15) {
    throw "DoVerb blocked for $($timer.Elapsed.TotalSeconds) seconds"
  }
  if ($OfficeHost -eq 'word') {
    $document.SaveAs2($outputPath)
  } else {
    $document.SaveAs($outputPath)
    $document.Saved = $true
  }
  Write-Output "PASS: $OfficeHost ProgID=$progId DoVerbMs=$($timer.ElapsedMilliseconds) Path=$outputPath"
} finally {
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
    Invoke-OfficeRetry { $application.Quit() }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($application)
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
