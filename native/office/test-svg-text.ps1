param(
  [string]$OutputDirectory,
  [switch]$InjectFailure
)
Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$fixtures = Join-Path $PSScriptRoot 'tests\text-fixtures'
$provided = $PSBoundParameters.ContainsKey('OutputDirectory')
if ($provided) {
  $root = [System.IO.Path]::GetFullPath($OutputDirectory)
  if (-not (Test-Path -LiteralPath $root)) {
    throw "Output directory does not exist: $root"
  }
  $work = Join-Path $root ('office-text-' + [guid]::NewGuid())
} else {
  $work = Join-Path $env:TEMP ('MolDesign-office-text-' + [guid]::NewGuid())
}
$work = [System.IO.Path]::GetFullPath($work)
New-Item -ItemType Directory -Force -Path $work | Out-Null
if ($provided -and -not $work.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Refusing to create work directory outside caller root: $work"
}

function Get-EmfInkBounds([string]$path) {
  $image = [System.Drawing.Imaging.Metafile]::new($path)
  try {
    $scale = 2
    $bitmap = New-Object System.Drawing.Bitmap(
      [int]($image.Width * $scale), [int]($image.Height * $scale)
    )
    try {
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.Clear([System.Drawing.Color]::White)
        $graphics.DrawImage($image, 0, 0, $bitmap.Width, $bitmap.Height)
      } finally {
        $graphics.Dispose()
      }
      $minX = $bitmap.Width
      $minY = $bitmap.Height
      $maxX = -1
      $maxY = -1
      for ($y = 0; $y -lt $bitmap.Height; $y++) {
        for ($x = 0; $x -lt $bitmap.Width; $x++) {
          $pixel = $bitmap.GetPixel($x, $y)
          if ($pixel.R -lt 250 -or $pixel.G -lt 250 -or $pixel.B -lt 250) {
            if ($x -lt $minX) { $minX = $x }
            if ($y -lt $minY) { $minY = $y }
            if ($x -gt $maxX) { $maxX = $x }
            if ($y -gt $maxY) { $maxY = $y }
          }
        }
      }
      if ($maxX -lt 0) { return @(-1, -1, -1, -1) }
      return @($minX, $minY, $maxX, $maxY)
    } finally {
      $bitmap.Dispose()
    }
  } finally {
    $image.Dispose()
  }
}

function Get-InkWidth([string]$path) {
  $bounds = Get-EmfInkBounds $path
  return [math]::Round(($bounds[2] - $bounds[0] + 1) / 2)
}

function Get-RenderedHash([string]$path) {
  $image = [System.Drawing.Imaging.Metafile]::new($path)
  try {
    $scale = 4
    $bitmap = New-Object System.Drawing.Bitmap(
      [int]($image.Width * $scale), [int]($image.Height * $scale)
    )
    try {
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.Clear([System.Drawing.Color]::White)
        $graphics.DrawImage($image, 0, 0, $bitmap.Width, $bitmap.Height)
      } finally {
        $graphics.Dispose()
      }
      $stream = New-Object System.IO.MemoryStream
      try {
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
          return [BitConverter]::ToString($sha.ComputeHash($stream.ToArray())).Replace('-', '')
        } finally {
          $sha.Dispose()
        }
      } finally {
        $stream.Dispose()
      }
    } finally {
      $bitmap.Dispose()
    }
  } finally {
    $image.Dispose()
  }
}

$helper = $null
try {
  & "$PSScriptRoot\build.ps1" -OutputDirectory $work
  if ($LASTEXITCODE -ne 0) {
    throw 'Office helper build failed'
  }
  $helper = Join-Path $work 'MolDesign.Office.exe'
  $utf8 = New-Object System.Text.UTF8Encoding($false)

  function Render-Fixture([string]$name) {
    $svgPath = Join-Path $fixtures ($name + '.svg')
    if (-not (Test-Path $svgPath)) {
      throw "Missing fixture: $svgPath"
    }
    $emfPath = Join-Path $work ($name + '.emf')
    $requestPath = Join-Path $work ($name + '.json')
    $svg = [System.IO.File]::ReadAllText($svgPath, [System.Text.Encoding]::UTF8)
    $json = @{ Svg = $svg; OutputPath = $emfPath } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($requestPath, $json, $utf8)
    & $helper render-emf $requestPath | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $emfPath)) {
      throw "render-emf failed for $name (exit $LASTEXITCODE)"
    }
    return $emfPath
  }

  $positioned = Get-RenderedHash (Render-Fixture 'positioned')
  $reference = Get-RenderedHash (Render-Fixture 'reference')
  $mixed = Get-RenderedHash (Render-Fixture 'mixed')
  $whole = Get-RenderedHash (Render-Fixture 'whole')
  $part = Get-RenderedHash (Render-Fixture 'part-only')
  $spans = Get-RenderedHash (Render-Fixture 'spans')
  $centeredFull = Get-RenderedHash (Render-Fixture 'full-centered')

  if ($positioned -ne $reference) {
    throw "positioned.svg differs from reference.svg ($positioned vs $reference)"
  }
  if ($mixed -ne $whole) {
    throw "mixed.svg differs from whole.svg ($mixed vs $whole)"
  }
  if ($spans -ne $centeredFull) {
    throw "spans.svg differs from full-centered.svg ($spans vs $centeredFull)"
  }
  if ($part -eq $whole) {
    throw 'part-only.svg unexpectedly equals whole.svg'
  }

  $onePath = Render-Fixture 'one'
  $twoPath = Render-Fixture 'two'
  $acrossPath = Render-Fixture 'across'
  $nonePath = Render-Fixture 'none'
  $one = Get-RenderedHash $onePath
  $two = Get-RenderedHash $twoPath
  $across = Get-RenderedHash $acrossPath
  $none = Get-RenderedHash $nonePath
  $oneBounds = Get-EmfInkBounds $onePath
  $twoBounds = Get-EmfInkBounds $twoPath
  $noneBounds = Get-EmfInkBounds $nonePath
  $oneWidth = [math]::Round(($oneBounds[2] - $oneBounds[0] + 1) / 2)
  $twoWidth = [math]::Round(($twoBounds[2] - $twoBounds[0] + 1) / 2)
  $noneWidth = [math]::Round(($noneBounds[2] - $noneBounds[0] + 1) / 2)
  if ([math]::Abs($oneWidth - 97) -gt 1) { throw "one.svg width $oneWidth != 97" }
  if ([math]::Abs($twoWidth - 102) -gt 1) { throw "two.svg width $twoWidth != 102" }
  if ([math]::Abs($noneWidth - 91) -gt 1) { throw "none.svg width $noneWidth != 91" }
  if ($one -eq $two) { throw 'one.svg and two.svg have the same pixels' }
  if ($across -ne $one) { throw 'across.svg should equal one.svg' }

  $defaultRaw = Get-RenderedHash (Render-Fixture 'default-raw')
  $defaultNoSpace = Get-RenderedHash (Render-Fixture 'default-no-space')
  $defaultDouble = Get-RenderedHash (Render-Fixture 'default-double')
  $defaultBoundary = Get-RenderedHash (Render-Fixture 'default-boundary')
  $defaultSeparate = Get-RenderedHash (Render-Fixture 'default-separate-space')
  $defaultSpaceSpan = Get-RenderedHash (Render-Fixture 'default-space-span')
  if ($defaultBoundary -ne $defaultRaw) { throw 'default-boundary should equal default-raw' }
  if ($defaultSeparate -ne $defaultRaw) { throw 'default-separate-space should equal default-raw' }
  if ($defaultSpaceSpan -ne $defaultRaw) { throw 'default-space-span should equal default-raw' }
  if ($defaultDouble -ne $defaultRaw) { throw 'default-double should collapse to default-raw' }
  if ($defaultNoSpace -ne $none) { throw 'default-no-space should equal none' }

  $preserveSeparate = Get-RenderedHash (Render-Fixture 'preserve-separate-space')
  $preserveSpaceSpan = Get-RenderedHash (Render-Fixture 'preserve-space-span')
  if ($preserveSeparate -ne $one) { throw 'preserve-separate-space should equal one' }
  if ($preserveSpaceSpan -ne $one) { throw 'preserve-space-span should equal one' }

  $tail = Render-Fixture 'default-styled-tail'
  $head = Render-Fixture 'default-styled-head'
  $nogap = Render-Fixture 'default-styled-nogap'
  $tailWidth = Get-InkWidth $tail
  $headWidth = Get-InkWidth $head
  $nogapWidth = Get-InkWidth $nogap
  if ([math]::Abs($tailWidth - $headWidth) -gt 1) {
    throw "styled tail/head widths differ: $tailWidth vs $headWidth"
  }
  if ([math]::Abs($tailWidth - 97) -gt 1) { throw "styled tail width $tailWidth != 97" }
  if ([math]::Abs($nogapWidth - 91) -gt 1) { throw "styled no-gap width $nogapWidth != 91" }

  $preserveTail = Render-Fixture 'preserve-styled-tail'
  $preserveHead = Render-Fixture 'preserve-styled-head'
  $preserveNogap = Render-Fixture 'preserve-styled-nogap'
  $preserveTailWidth = Get-InkWidth $preserveTail
  $preserveHeadWidth = Get-InkWidth $preserveHead
  $preserveNogapWidth = Get-InkWidth $preserveNogap
  if ([math]::Abs($preserveTailWidth - $preserveHeadWidth) -gt 1) {
    throw "preserve styled tail/head widths differ: $preserveTailWidth vs $preserveHeadWidth"
  }
  if ([math]::Abs($preserveTailWidth - 97) -gt 1) {
    throw "preserve styled tail width $preserveTailWidth != 97"
  }
  if ([math]::Abs($preserveNogapWidth - 91) -gt 1) {
    throw "preserve styled no-gap width $preserveNogapWidth != 91"
  }

  $redRef = Get-RenderedHash (Render-Fixture 'red-ref')
  $redPretty = Get-RenderedHash (Render-Fixture 'red-pretty')
  $redNewline = Get-RenderedHash (Render-Fixture 'red-newline')
  if ($redRef -ne $redPretty -or $redRef -ne $redNewline) {
    throw 'red-ref/red-pretty/red-newline should have the same pixels'
  }
  $redWidth = Get-InkWidth (Render-Fixture 'red-ref')
  if ([math]::Abs($redWidth - 97) -gt 1) { throw "red-ref width $redWidth != 97" }

  $boldTail = Get-RenderedHash (Render-Fixture 'bold-tail')
  $boldControl = Get-RenderedHash (Render-Fixture 'bold-control')
  if ($boldTail -ne $boldControl) { throw 'bold-tail and bold-control should have the same pixels' }
  $boldWidth = Get-InkWidth (Render-Fixture 'bold-tail')
  if ([math]::Abs($boldWidth - 99) -gt 1) { throw "bold-tail width $boldWidth != 99" }

  $centeredPath = Render-Fixture 'centered'
  $plainPath = Render-Fixture 'plain'
  $centered = Get-EmfInkBounds $centeredPath
  $plain = Get-EmfInkBounds $plainPath
  if ([math]::Abs($centered[0] - $plain[0]) -gt 1 -or
      [math]::Abs($centered[2] - $plain[2]) -gt 1) {
    throw "centered.svg horizontal bounds $($centered -join ',') differ from plain.svg $($plain -join ',')"
  }
  if ($centered[3] -le ($plain[3] + 2)) {
    throw "centered.svg subscript did not move down: $($centered -join ',') vs $($plain -join ',')"
  }

  $nested = Get-RenderedHash (Render-Fixture 'nested')
  $absolute = Get-RenderedHash (Render-Fixture 'absolute')
  $unplaced = Get-RenderedHash (Render-Fixture 'unplaced')
  if ($nested -ne $absolute) {
    throw "nested.svg differs from absolute.svg ($nested vs $absolute)"
  }
  if ($nested -eq $unplaced) {
    throw 'nested.svg unexpectedly equals unplaced.svg'
  }
  foreach ($name in 'nested-empty', 'nested-indented') {
    if ((Get-RenderedHash (Render-Fixture $name)) -ne $absolute) {
      throw "$name.svg lost the outer position before the first visible glyph"
    }
  }

  $shorthand = Get-RenderedHash (Render-Fixture 'font-shorthand')
  $longhand = Get-RenderedHash (Render-Fixture 'font-longhand')
  if ($shorthand -ne $longhand) {
    throw "Inline CSS font shorthand differs from longhand ($shorthand vs $longhand)"
  }
  $fallback = Get-RenderedHash (Render-Fixture 'paint-fallback')
  $solid = Get-RenderedHash (Render-Fixture 'paint-solid')
  if ($fallback -ne $solid) {
    throw "Gradient fallback differs from the solid paint reference ($fallback vs $solid)"
  }
  $transforms = Get-RenderedHash (Render-Fixture 'transform-list')
  $matrix = Get-RenderedHash (Render-Fixture 'transform-matrix')
  if ($transforms -ne $matrix) {
    throw "Equipment transform list differs from its explicit matrix ($transforms vs $matrix)"
  }

  if ($InjectFailure) {
    throw 'Injected failure for output-directory cleanup test'
  }
  Write-Output 'PASS: text chunks, whitespace, centered subscript, nested position, CSS fonts, paint fallbacks and transforms match'
} finally {
  if (Test-Path $work) {
    $resolved = [System.IO.Path]::GetFullPath($work)
    if ($provided) {
      Write-Output "Kept caller artifacts: $resolved"
    } elseif ($resolved.StartsWith([System.IO.Path]::GetFullPath($env:TEMP), [System.StringComparison]::OrdinalIgnoreCase)) {
      Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}
