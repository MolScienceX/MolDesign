param(
  [string]$OutputDirectory = "$PSScriptRoot\..\..\resources\office"
)

$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $compiler)) {
  throw '未找到 .NET Framework C# 编译器'
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$sources = @(
  "$PSScriptRoot\MolDesign.Office.cs",
  "$PSScriptRoot\SvgVectorDocument.cs"
)
$target = "$OutputDirectory\MolDesign.Office.exe"

& $compiler /nologo /target:exe /platform:x64 /optimize+ /out:$target /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Runtime.Serialization.dll /reference:System.Xml.dll /reference:Microsoft.CSharp.dll $sources
if ($LASTEXITCODE -ne 0) {
  throw 'Office 助手编译失败'
}
