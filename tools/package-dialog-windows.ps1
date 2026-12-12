param([Parameter(Mandatory=$true)][string]$Path, [ValidateSet('choose-folder','dismiss-chooser','replace')][string]$SampleAction)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
. (Join-Path $PSScriptRoot 'package-dialog-windows-filename.ps1')
# The runner exposes some standard Win32 controls as generic UIA panes. Operate
# their observed native Edit/Button handles when UIA patterns are unavailable.
# https://learn.microsoft.com/windows/win32/winmsg/wm-settext
# https://learn.microsoft.com/windows/win32/controls/bm-click
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PackageDialogControl {
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW",SetLastError=true)]
 public static extern IntPtr SetText(IntPtr hwnd,uint message,UIntPtr wParam,string text,uint flags,uint timeout,out UIntPtr result);
 [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",SetLastError=true)]
 public static extern IntPtr Click(IntPtr hwnd,uint message,UIntPtr wParam,IntPtr lParam,uint flags,uint timeout,out UIntPtr result);
 [DllImport("user32.dll")]
 public static extern bool SetForegroundWindow(IntPtr hwnd);
}
'@
try {
$root = [System.Windows.Automation.AutomationElement]::RootElement
$condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty, '#32770')
$applicationIds=@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:MARKWRITER_BINARY } | ForEach-Object ProcessId)
if(-not $applicationIds.Count){throw 'Installed test application process not found for OS dialog ownership'}
$dialogTitlePattern = switch ($SampleAction) {
 'choose-folder' { '^Choose Folder for MarkWriter Samples$' }
 'dismiss-chooser' { '^Choose Folder for MarkWriter Samples$' }
 'replace' { '^Replace Existing Sample ZIP\?$' }
 default { 'Open|Save|Export|^Choose a SQL DDL file$' }
}
$buttonTitlePattern = switch ($SampleAction) {
 'choose-folder' { '^(Select Folder|Open|Choose)$' }
 'dismiss-chooser' { '^Cancel$' }
 'replace' { '^Replace$' }
 default { '^(Open|Save|Export)$' }
}
$dialog = $null
for ($attempt=0; $attempt -lt 300; $attempt++) {
  $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
  foreach ($window in $windows) {
    $windowTitle = $window.Current.Name
    $windowProcessId = $window.Current.ProcessId
    if (($windowTitle -match $dialogTitlePattern) -and ($applicationIds -contains $windowProcessId) -and -not $window.Current.IsOffscreen) { $dialog=$window; break }
  }
  if ($dialog) { break }
  Start-Sleep -Milliseconds 100
}
if (-not $dialog) {
  $visible=$root.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
  $visible | ForEach-Object { Write-Output ($_.Current.Name+' / '+$_.Current.ClassName+' / PID '+$_.Current.ProcessId) }
  throw 'No ordinary OS file dialog appeared within30s'
}
# CommonItemDialog may expose File name as an editable ComboBox rather than
# a standalone Edit. Wait for that real control after the owned window appears.
if ($SampleAction -ne 'dismiss-chooser' -and $SampleAction -ne 'replace') {
  $inputCondition = [System.Windows.Automation.OrCondition]::new(
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Edit'))
  $selection = Wait-PackageDialogFileName -WindowHandle ([IntPtr]$dialog.Current.NativeWindowHandle) `
    -OwnerProcessId $windowProcessId -Title $windowTitle -ResolveDialog {
      param($Handle)
      [System.Windows.Automation.AutomationElement]::FromHandle($Handle)
    } -FindFileName {
      param($CurrentDialog, $OwnerProcessId)
      $edits = $CurrentDialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $inputCondition)
      foreach ($edit in $edits) {
        $current = $edit.Current
        $fileNameControl = $current.Name -match '^(File name|Folder)' -or $current.AutomationId -eq '1148' -or
          ($current.ClassName -eq 'Edit' -and $current.AutomationId -eq '1001')
        if ($fileNameControl -and -not $current.IsOffscreen -and $current.ProcessId -eq $OwnerProcessId) {
          $pattern = $null
          if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
            return [pscustomobject]@{ Field = $edit; Value = $pattern }
          }
          if ($current.ClassName -eq 'Edit' -and $current.NativeWindowHandle -ne 0) {
            return [pscustomobject]@{ Field = $edit; Value = $null }
          }
        }
      }
    }
  $dialog = $selection.Dialog
  if ($selection.Value) {
    $selection.Value.SetValue($Path)
  } else {
    $messageResult = [UIntPtr]::Zero
    $editHandle = [IntPtr]$selection.Field.Current.NativeWindowHandle
    $sendResult = [PackageDialogControl]::SetText($editHandle, 0x000C, [UIntPtr]::Zero, $Path, 2, 5000, [ref]$messageResult)
    if ($sendResult -eq [IntPtr]::Zero -or $messageResult -eq [UIntPtr]::Zero) { throw 'Native filename Edit rejected WM_SETTEXT' }
  }
}
$buttonCondition=[System.Windows.Automation.OrCondition]::new(
 [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button),
 [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ClassNameProperty,'Button'))
$buttons=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,$buttonCondition)
foreach($button in $buttons) {
  if($button.Current.Name -match $buttonTitlePattern) {
    $dialogTitle=$dialog.Current.Name
    $pattern=$null
    if($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}else{
     if($button.Current.ClassName -ne 'Button' -or $button.Current.NativeWindowHandle -eq 0){throw 'Confirmation has no supported native button'}
     [PackageDialogControl]::SetForegroundWindow([IntPtr]$dialog.Current.NativeWindowHandle) | Out-Null
     $messageResult=[UIntPtr]::Zero
     if([PackageDialogControl]::Click([IntPtr]$button.Current.NativeWindowHandle,0x00F5,[UIntPtr]::Zero,[IntPtr]::Zero,2,5000,[ref]$messageResult) -eq [IntPtr]::Zero){throw 'Native confirmation button timed out'}
    }
    Write-Output ('Completed OS dialog: '+$dialogTitle)
    exit 0
  }
}
throw 'No normal Open/Save confirmation button'

} catch {
 $dialogFailure=$_
 $cause=$dialogFailure.Exception.GetBaseException()
 Write-Warning ('Native dialog failure {0} (HRESULT 0x{1:X8})' -f $cause.GetType().FullName,$cause.HResult)
 $evidenceDirectory = if ($env:MARKWRITER_PACKAGE_DIALOG_EVIDENCE) { $env:MARKWRITER_PACKAGE_DIALOG_EVIDENCE } else { 'package-acceptance-results' }
 try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $bounds=[System.Windows.Forms.SystemInformation]::VirtualScreen
  $capture=[System.Drawing.Bitmap]::new($bounds.Width,$bounds.Height)
  $graphics=[System.Drawing.Graphics]::FromImage($capture)
  try {
   $graphics.CopyFromScreen($bounds.Left,$bounds.Top,0,0,$bounds.Size)
   $capture.Save((Join-Path (Resolve-Path -LiteralPath $evidenceDirectory).Path 'os-dialog-failure.png'))
  } finally {$graphics.Dispose();$capture.Dispose()}
  if($dialog){
   $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Select-Object -First 300 | ForEach-Object {
    @{name=$_.Current.Name;id=$_.Current.AutomationId;type=$_.Current.ControlType.ProgrammaticName;class=$_.Current.ClassName;pid=$_.Current.ProcessId;offscreen=$_.Current.IsOffscreen}
   } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'native-dialog-tree.json')
  }
 } catch {Write-Warning ('Native diagnostic capture failed: '+$_)}
 throw $dialogFailure
}
