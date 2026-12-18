param(
  [string]$InstallerPath = "release/MolDesign-$((Get-Content -LiteralPath package.json -Raw -Encoding UTF8 | ConvertFrom-Json).productVersion)-x64.exe"
)

$ErrorActionPreference = 'Stop'
$installer = (Resolve-Path $InstallerPath).Path
$process = Start-Process -FilePath $installer -PassThru
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class InstallerLicenseTest { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam); }'

try {
  $processCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
    $process.Id
  )
  $buttonCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $allCondition = [System.Windows.Automation.Condition]::TrueCondition
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  $licenseFound = $false

  while (-not $licenseFound -and -not $process.HasExited -and [DateTime]::UtcNow -lt $deadline) {
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
      [System.Windows.Automation.TreeScope]::Children,
      $processCondition
    )
    foreach ($window in $windows) {
      $elements = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $allCondition)
      $text = ($elements | ForEach-Object { $_.Current.Name }) -join "`n"
      if ($text.Contains('Apache License 2.0') -and $text.Contains('licenses/NOTICE.txt') -and $text.Contains('分子结构上传云端')) {
        $licenseFound = $true
        break
      }

      $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
      foreach ($button in $buttons) {
        if ($button.Current.Name -match '下一步|Next') {
          $buttonHandle = New-Object IntPtr($button.Current.NativeWindowHandle)
          [InstallerLicenseTest]::SendMessage($buttonHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
          break
        }
      }
    }
    Start-Sleep -Milliseconds 300
    $process.Refresh()
  }

  if (-not $licenseFound) {
    throw '安装协议页未显示预期的完整中文内容'
  }
  Write-Output 'PASS: NSIS license page displays Chinese agreement text correctly'
} finally {
  if (-not $process.HasExited) {
    $process.Kill()
  }
}
