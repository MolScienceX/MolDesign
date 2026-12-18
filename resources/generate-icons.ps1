param(
  [string]$OutputDirectory = $PSScriptRoot
)

$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $compiler)) {
  throw '未找到 .NET Framework C# 编译器'
}

$target = Join-Path $OutputDirectory 'GenerateIcons.exe'
& $compiler /nologo /target:exe /platform:anycpu /optimize+ /out:$target /reference:System.Drawing.dll /reference:System.Xml.dll "$PSScriptRoot\GenerateIcons.cs" "$PSScriptRoot\..\native\office\SvgVectorDocument.cs"
if ($LASTEXITCODE -ne 0) {
  throw '图标生成器编译失败'
}

try {
  & $target "$PSScriptRoot\logo.svg" $OutputDirectory
  if ($LASTEXITCODE -ne 0) {
    throw '图标生成失败'
  }
} finally {
  Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
}
