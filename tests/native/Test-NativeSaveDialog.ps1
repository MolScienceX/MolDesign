param(
  [string]$OutputDirectory = 'test-results/native-save-dialog'
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$OutputDirectory = (Resolve-Path $OutputDirectory).Path
$helper = (Resolve-Path 'resources/office/MolDesign.Office.exe').Path
$targetPath = Join-Path $OutputDirectory 'native-dialog-check.mold'
$requestPath = Join-Path $OutputDirectory 'request.json'
$outputPath = Join-Path $OutputDirectory 'response.json'
$errorPath = Join-Path $OutputDirectory 'error.txt'
$request = @{
  DefaultPath = $targetPath
  Filters = @(
    @{ Name = '分子设计文档（.mold）'; Extensions = @('mold') },
    @{ Name = 'MOL V3000 文件'; Extensions = @('mol') },
    @{ Name = 'MOL V2000 文件'; Extensions = @('mol') }
  )
  OwnerHandle = ''
} | ConvertTo-Json -Depth 5 -Compress
[System.IO.File]::WriteAllText($requestPath, $request, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
$process = $null
try {
  if (Test-Path $targetPath) {
    Remove-Item -LiteralPath $targetPath -Force
  }
  $process = Start-Process -FilePath $helper -ArgumentList @('save-dialog', $requestPath) -RedirectStandardOutput $outputPath -RedirectStandardError $errorPath -PassThru
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $windowCondition = New-Object System.Windows.Automation.AndCondition(
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id)),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window))
  )
  $window = $null
  $deadline = [DateTime]::UtcNow.AddSeconds(10)
  while ($window -eq $null -and -not $process.HasExited -and [DateTime]::UtcNow -lt $deadline) {
    $window = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $windowCondition)
    if ($window -eq $null) {
      Start-Sleep -Milliseconds 200
    }
    $process.Refresh()
  }
  if ($process.HasExited) {
    throw "原生保存对话框提前退出，退出码 $($process.ExitCode)：$([System.IO.File]::ReadAllText($errorPath))"
  }
  if ($window -eq $null) {
    throw '未找到原生保存对话框窗口'
  }
  $editCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Edit')
  $edits = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
  if ($edits.Count -eq 0) {
    throw '未找到原生保存对话框的文件名输入框'
  }
  $fileNameEdit = $edits.Item(0)
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class NativeDialogTest { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam); [DllImport("user32.dll", EntryPoint="SendMessageW", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageText(IntPtr hWnd, uint message, IntPtr wParam, string lParam); }'
  $fileNameHandle = New-Object IntPtr($fileNameEdit.Current.NativeWindowHandle)
  [NativeDialogTest]::SendMessageText($fileNameHandle, 0x000C, [IntPtr]::Zero, $targetPath) | Out-Null
  $buttonCondition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Button')
  $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
  $saveButton = $null
  foreach ($button in $buttons) {
    if ($button.Current.Name -match '保存|Save') {
      $saveButton = $button
      break
    }
  }
  if ($saveButton -eq $null) {
    throw '未找到原生保存对话框的保存按钮'
  }
  $buttonHandle = New-Object IntPtr($saveButton.Current.NativeWindowHandle)
  [NativeDialogTest]::SendMessage($buttonHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
  if (-not $process.WaitForExit(15000)) {
    $process.Kill()
    throw '原生保存对话框未在 15 秒内完成'
  }
  if ($process.ExitCode -ne $null -and $process.ExitCode -ne 0) {
    throw "Native SaveFileDialog exit=$($process.ExitCode); error=$([System.IO.File]::ReadAllText($errorPath)); output=$([System.IO.File]::ReadAllText($outputPath))"
  }
  $response = [System.IO.File]::ReadAllText($outputPath) | ConvertFrom-Json
  if ($response.canceled -or $response.filterIndex -ne 1 -or $response.filePath -ne $targetPath) {
    throw "原生保存对话框返回值不正确：$($response | ConvertTo-Json -Compress)"
  }
  Write-Output "PASS: native SaveFileDialog path=$($response.filePath) filterIndex=$($response.filterIndex)"
} finally {
  if ($process -ne $null -and -not $process.HasExited) {
    $process.Kill()
  }
}
