<#
.SYNOPSIS
  重建原生组件并与 resources/native-hashes.json 比对，用于发布前确认"仓库里的 EXE 来自当前源码"。

.DESCRIPTION
  产物写到临时目录，不覆盖受版本控制的 resources/ 内容。比对失败即为发布阻断项。
  只在 Windows + MSVC/ATL + .NET Framework 环境下可用。
#>
param(
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'
if (-not $OutputRoot) {
  $OutputRoot = Join-Path $env:TEMP ("moldesign-native-verify-" + [guid]::NewGuid().ToString('N'))
}

try {
  & (Join-Path $PSScriptRoot 'build-native.ps1') -OutputRoot $OutputRoot
  node (Join-Path $PSScriptRoot 'verify-native.mjs') --compare $OutputRoot
  if ($LASTEXITCODE -ne 0) {
    throw '原生组件重建比对未通过'
  }
}
finally {
  if (Test-Path $OutputRoot) {
    Remove-Item -Recurse -Force $OutputRoot -ErrorAction SilentlyContinue
  }
}
