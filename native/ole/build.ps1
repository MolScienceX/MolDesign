param(
  [ValidateSet('x64', 'Win32')]
  [string]$Platform = 'x64',
  [ValidateSet('Debug', 'Release')]
  [string]$Configuration = 'Release',
  # 资源根目录；默认写回仓库 resources/，重建比对时指向临时目录。
  [string]$OutputRoot = (Join-Path $PSScriptRoot '..\..\resources')
)

$ErrorActionPreference = 'Stop'
$vsWhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vsWhere)) {
  throw '未找到 Visual Studio Installer/vswhere.exe'
}
$installation = & $vsWhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.ATL -property installationPath
if (-not $installation) {
  throw '未找到带 MSVC 和 ATL 的 C++ 构建环境'
}
$fileSystem = New-Object -ComObject Scripting.FileSystemObject
$sourceDirectory = $fileSystem.GetFolder($PSScriptRoot).ShortPath
$buildDirectory = Join-Path $sourceDirectory "out\$Platform\$Configuration"
& "$PSScriptRoot\build-native.cmd" $installation $sourceDirectory $Platform $Configuration
if ($LASTEXITCODE -ne 0) {
  throw 'OLE 工程编译失败'
}

$outputDirectory = Join-Path $OutputRoot "ole\$Platform"
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
Copy-Item (Join-Path $buildDirectory 'MolDesign.Ole.exe') (Join-Path $outputDirectory 'MolDesign.Ole.exe') -Force
Copy-Item (Join-Path $buildDirectory 'MolDesign.OleSmokeTests.exe') (Join-Path $outputDirectory 'MolDesign.OleSmokeTests.exe') -Force
Copy-Item (Join-Path $buildDirectory 'MolDesign.OleStorageInspect.exe') (Join-Path $outputDirectory 'MolDesign.OleStorageInspect.exe') -Force
Copy-Item (Join-Path $buildDirectory 'MolDesign.OleStorageTransactionTests.exe') (Join-Path $outputDirectory 'MolDesign.OleStorageTransactionTests.exe') -Force
Copy-Item (Join-Path $buildDirectory 'MolDesign.OleObjectLifecycleTests.exe') (Join-Path $outputDirectory 'MolDesign.OleObjectLifecycleTests.exe') -Force
Write-Output "OLE build complete: $outputDirectory"
