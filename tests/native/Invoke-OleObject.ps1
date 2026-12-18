param(
  [Parameter(Mandatory = $true)]
  [string]$DocumentPath,
  [ValidateSet('word', 'powerpoint')]
  [string]$OfficeHost = 'word',
  [int]$Verb = 1
)

$ErrorActionPreference = 'Stop'
$application = $null
$document = $null
try {
  if ($OfficeHost -eq 'word') {
    $application = New-Object -ComObject Word.Application
    $application.Visible = $false
    $application.DisplayAlerts = 0
    $document = $application.Documents.Open($DocumentPath)
    $shape = $document.InlineShapes[1]
  } else {
    $application = New-Object -ComObject PowerPoint.Application
    $application.Visible = -1
    $application.DisplayAlerts = 1
    $document = $application.Presentations.Open($DocumentPath)
    $shape = $document.Slides[1].Shapes[1]
  }

  Write-Output ("OLE ProgID: " + $shape.OLEFormat.ProgID)
  $shape.OLEFormat.DoVerb($Verb)
} finally {
  if ($shape -ne $null) {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shape)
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
