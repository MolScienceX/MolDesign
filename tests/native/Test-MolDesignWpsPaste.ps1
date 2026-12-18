param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [string]$Sample = 'clipboard',
  [ValidateSet('Default', 'Vector', 'Embedded')]
  [string[]]$PasteModes = @('Default', 'Vector', 'Embedded')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if ($Sample -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$') {
  throw 'Sample must be a short file-safe label.'
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$OutputDirectory = (Resolve-Path -LiteralPath $OutputDirectory).Path
$runDirectory = Join-Path $OutputDirectory ("$Sample-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $runDirectory | Out-Null

function Read-Shape($Shape) {
  $result = [ordered]@{ type = [int]$Shape.Type; widthPt = [double]$Shape.Width; heightPt = [double]$Shape.Height }
  foreach ($property in 'Id','Left','Top') {
    try { $result[$property.ToLowerInvariant()] = [double]$Shape.$property } catch {}
  }
  try { $result.progId = [string]$Shape.OLEFormat.ProgID } catch {}
  return [pscustomobject]$result
}

function Read-WriterShapes($Document) {
  foreach ($collection in $Document.InlineShapes, $Document.Shapes) {
    for ($i = 1; $i -le $collection.Count; $i++) {
      Read-Shape ($collection.Item($i))
    }
  }
}

function Read-SlideShapes($Slide) {
  for ($i = 1; $i -le $Slide.Shapes.Count; $i++) {
    Read-Shape ($Slide.Shapes.Item($i))
  }
}

function Read-PackageParts([string]$DocumentPath) {
  $archive = [IO.Compression.ZipFile]::OpenRead($DocumentPath)
  try {
    foreach ($part in $archive.Entries) {
      if ($part.FullName -match '^(word|ppt)/(embeddings|media)/' -and $part.Length -gt 0) {
        [pscustomobject]@{ path = $part.FullName; bytes = $part.Length }
      }
    }
  } finally {
    $archive.Dispose()
  }
}

# Probe the material already on the clipboard. Only new documents in runDirectory
# belong to the probe. An existing WPS instance may serve COM requests.
$results = foreach ($hostName in 'Writer','Presentation') {
  foreach ($mode in $PasteModes) {
    $application = $null
    $document = $null
    $reopened = $null
    $row = [ordered]@{ sample = $Sample; host = $hostName; paste = $mode }
    $stage = 'activation'
    try {
      if ($hostName -eq 'Writer') {
        $application = New-Object -ComObject KWPS.Application
        $row.version = [string]$application.Version
        $document = $application.Documents.Add()
        $stage = 'paste'
        $destination = $document.Range(0, 0)
        switch ($mode) {
          'Default' { $destination.Paste() }
          'Vector' { $destination.PasteSpecial([type]::Missing, $false, 0, $false, 9) }
          'Embedded' { $destination.PasteSpecial([type]::Missing, $false, 0, $false, 0) }
        }
        $file = Join-Path $runDirectory "$hostName-$mode.docx"
        $row.initial = @(Read-WriterShapes $document)
        $stage = 'save'
        $document.SaveAs2($file, 12)
        $document.Close(0)
        $document = $null
        $stage = 'reopen'
        $reopened = $application.Documents.Open($file, $false, $true)
        $row.reopened = @(Read-WriterShapes $reopened)
      } else {
        $application = New-Object -ComObject KWPP.Application
        $row.version = [string]$application.Version
        $document = $application.Presentations.Add(-1)
        $slide = $document.Slides.Add(1, 12)
        $stage = 'paste'
        switch ($mode) {
          'Default' { $null = $slide.Shapes.Paste() }
          'Vector' { $null = $slide.Shapes.PasteSpecial(2) }
          'Embedded' { $null = $slide.Shapes.PasteSpecial(10) }
        }
        $file = Join-Path $runDirectory "$hostName-$mode.pptx"
        $row.initial = @(Read-SlideShapes $slide)
        $stage = 'save'
        $document.SaveAs($file, 24)
        $document.Close()
        $document = $null
        $stage = 'reopen'
        $reopened = $application.Presentations.Open($file, -1, 0, 0)
        $row.reopened = @(Read-SlideShapes ($reopened.Slides.Item(1)))
      }
      $row.file = $file
      $stage = 'package'
      $row.packageParts = @(Read-PackageParts $file)
    } catch {
      $row.stage = $stage
      $row.error = $_.Exception.Message
      $row.hresult = $_.Exception.HResult
    } finally {
      foreach ($item in $reopened, $document) {
        if ($null -eq $item) { continue }
        try {
          if ($hostName -eq 'Writer') { $item.Close(0) }
          else { $item.Saved = -1; $item.Close() }
        } catch {}
      }
      if ($null -ne $application) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($application) }
    }
    [pscustomobject]$row
  }
}

$results | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $runDirectory 'matrix.json')
$runDirectory
