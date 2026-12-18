param(
  [switch]$IncludeOffice,
  [switch]$KeepRegistered
)

$ErrorActionPreference = 'Stop'
$server = Join-Path $PSScriptRoot '..\..\resources\ole\x64\MolDesign.Ole.exe'
$smokeTests = Join-Path $PSScriptRoot '..\..\resources\ole\x64\MolDesign.OleSmokeTests.exe'
$transactionTests = Join-Path $PSScriptRoot '..\..\resources\ole\x64\MolDesign.OleStorageTransactionTests.exe'
$lifecycleTests = Join-Path $PSScriptRoot '..\..\resources\ole\x64\MolDesign.OleObjectLifecycleTests.exe'
if (-not (Test-Path $server) -or -not (Test-Path $smokeTests) -or -not (Test-Path $transactionTests) -or -not (Test-Path $lifecycleTests)) {
  throw 'OLE 二进制不存在，请先运行 build.ps1'
}

$registration = Start-Process -FilePath $server -ArgumentList '/RegServer' -Wait -PassThru -WindowStyle Hidden
if ($registration.ExitCode -ne 0) {
  throw 'OLE 按用户注册失败'
}
try {
  $env:MOLDESIGN_OLE_NO_UI = '1'
  & $smokeTests
  if ($LASTEXITCODE -ne 0) {
    throw 'OLE 冒烟测试失败'
  }
  & $lifecycleTests
  if ($LASTEXITCODE -ne 0) {
    throw 'OLE 对象生命周期测试失败'
  }
  & $transactionTests
  if ($LASTEXITCODE -ne 0) {
    throw 'OLE 存储事务测试失败'
  }
  if ($IncludeOffice) {
    $officeOutput = Join-Path $PSScriptRoot '..\..\test-results\ole-spike'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\..\..\tests\native\Test-MolDesignOle.ps1" -OutputDirectory $officeOutput -OfficeHost word
    if ($LASTEXITCODE -ne 0) {
      throw 'Word OLE 技术钉验证失败'
    }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\..\..\tests\native\Test-MolDesignOle.ps1" -OutputDirectory $officeOutput -OfficeHost powerpoint
    if ($LASTEXITCODE -ne 0) {
      throw 'PowerPoint OLE 技术钉验证失败'
    }
  }
} finally {
  Remove-Item Env:\MOLDESIGN_OLE_NO_UI -ErrorAction SilentlyContinue
  if (-not $KeepRegistered) {
    $unregistration = Start-Process -FilePath $server -ArgumentList '/UnregServer' -Wait -PassThru -WindowStyle Hidden
    if ($unregistration.ExitCode -ne 0) {
      Write-Warning 'OLE 测试注册清理失败'
    }
  }
}
