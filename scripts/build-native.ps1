<#
.SYNOPSIS
  从 native/ 源码重建全部原生组件，可选输出到临时目录用于与 resources/native-hashes.json 比对。

.DESCRIPTION
  审核源码里带了 11 个预编译 EXE（Office 助手 + x64/Win32 OLE 与测试宿主）。本脚本把原来的
  手工构建步骤固化为一键执行，配合 `node scripts/verify-native.mjs --compare <dir>` 可验证
  "仓库里的 EXE 确实来自当前 native 源码"。

  只在 Windows + MSVC/ATL + .NET Framework 环境下可用；其它平台请跳过。

.PARAMETER OutputRoot
  资源根目录。默认写入仓库 resources/；重建比对时建议指向临时目录，避免覆盖受版本控制的 EXE。
#>
param(
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
if (-not $OutputRoot) {
  $OutputRoot = Join-Path $repoRoot 'resources'
}
$OutputRoot = [System.IO.Path]::GetFullPath($OutputRoot)
Write-Output "输出根目录：$OutputRoot"

& (Join-Path $PSScriptRoot '..\native\office\build.ps1') -OutputDirectory (Join-Path $OutputRoot 'office')
foreach ($platform in @('x64', 'Win32')) {
  & (Join-Path $PSScriptRoot '..\native\ole\build.ps1') -Platform $platform -Configuration Release -OutputRoot $OutputRoot
}

Write-Output "原生组件重建完成：$OutputRoot"
