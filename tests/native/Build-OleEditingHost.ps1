param(
  [string]$OutputDirectory = "$PSScriptRoot\..\..\test-results\office"
)

$ErrorActionPreference = 'Stop'
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $compiler)) {
  throw 'C# compiler not found'
}
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$source = Join-Path $PSScriptRoot 'OleEditingHost.cs'
$target = Join-Path $OutputDirectory 'OleEditingHost.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /out:$target /reference:Microsoft.CSharp.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Windows.Forms.dll $source
if ($LASTEXITCODE -ne 0) {
  throw 'OLE editing host build failed'
}
