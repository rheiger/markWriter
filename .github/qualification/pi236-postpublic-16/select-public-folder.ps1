# Single-purpose Windows Server 2025 scratch observer. No general dialog or key input.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'
function Test-DestinationName([string]$Value, [string]$Temp) {
  return $Temp -ieq 'D:\a\_temp' -and $Value -cmatch '\A[Dd]:\\a\\_temp\\markwriter-public-samples-[A-Za-z0-9]{6}\z'
}
function Assert-EmptyDestination {
  if (-not (Test-DestinationName $Path $env:RUNNER_TEMP)) { throw 'path' }
  foreach ($part in @('D:\a','D:\a\_temp',$Path)) {
    $item = Get-Item -LiteralPath $part -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'path' }
  }
  if ([IO.Directory]::GetFileSystemEntries($Path).Length) { throw 'nonempty' }
}
function Test-Address([string]$Value, [string]$Target) {
  return [string]::Equals($Value, 'Address: ' + $Target, [StringComparison]::OrdinalIgnoreCase)
}

$stage = 'native-preflight'
try {
  if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
      $env:RUNNER_ARCH -cne 'X64' -or $env:RUNNER_OS -cne 'Windows' -or $env:ImageOS -cnotmatch '^win25(?:-|$)' -or
      $env:GITHUB_REPOSITORY -cne 'rheiger/markWriter' -or $env:GITHUB_REF -cne 'refs/heads/codex/pi236-public-check' -or
      $env:MARKWRITER_ACCEPTANCE -or $env:MARKWRITER_BINARY -ine 'C:\Program Files\MarkWriter\markwriter.exe' -or
      (Get-FileHash -LiteralPath $env:MARKWRITER_BINARY).Hash -ine 'd159b075011b901fafba0df5b331e02f3c2cb5f2d7aead38b5edd739ee11d3ed') { throw 'runner' }
  Assert-EmptyDestination
  $stage = 'native-initialize'
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class SamplePicker {
  const string Title = "Choose Folder for MarkWriter Samples";
  [StructLayout(LayoutKind.Sequential)] struct Gui {
    public int size,flags;
    public IntPtr active,focus,capture,menu,move,caret;
    public int left,top,right,bottom;
  }
  delegate bool Visitor(IntPtr h, IntPtr arg);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, Visitor visit, IntPtr arg);
  [DllImport("user32")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h, uint flag);
  [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)]
  static extern IntPtr Send(IntPtr h,uint msg,IntPtr w,string s,uint flags,uint ms,out IntPtr result);
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)]
  static extern IntPtr Read(IntPtr h,uint msg,IntPtr w,StringBuilder s,uint flags,uint ms,out IntPtr result);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  static string Class(IntPtr h) { var s=new StringBuilder(128); GetClassName(h,s,s.Capacity); return s.ToString(); }
  static bool Mine(IntPtr h,uint pid) {
    uint id; return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out id)!=0 && id==pid && IsWindowVisible(h);
  }
  public static IntPtr Dialog(uint pid) {
    var h=GetForegroundWindow(); var s=new StringBuilder(128);
    if (!Mine(h,pid) || Class(h)!="#32770" || !IsWindowEnabled(h)) return IntPtr.Zero;
    GetWindowText(h,s,s.Capacity);
    return s.ToString()==Title && GetAncestor(h,2)==h ? h : IntPtr.Zero;
  }
  public static IntPtr Owner(IntPtr h) { return GetWindow(h,4); }
  public static IntPtr Guard(uint pid,IntPtr h,IntPtr owner) {
    var g=new Gui {size=Marshal.SizeOf<Gui>()}; uint id;
    if (h==IntPtr.Zero || Dialog(pid)!=h || owner==h || !Mine(owner,pid) || Owner(h)!=owner ||
        GetAncestor(owner,2)!=owner || !GetGUIThreadInfo(GetWindowThreadProcessId(h,out id),ref g) ||
        g.active!=h || (g.flags & 30)!=0 || g.capture!=IntPtr.Zero || g.menu!=IntPtr.Zero)
      throw new InvalidOperationException();
    return g.focus;
  }
  public static void NoModifiers() {
    foreach(int k in new[]{16,17,18,91,92}) if (GetAsyncKeyState(k)<0) throw new InvalidOperationException();
  }
  static bool Child(IntPtr c,IntPtr h,uint pid) { return Mine(c,pid) && GetAncestor(c,2)==h; }
  public static bool InAddressBand(IntPtr c,IntPtr h) {
    for(int i=0;i<12 && c!=IntPtr.Zero && c!=h;i++,c=GetAncestor(c,1)) {
      string cls=Class(c);
      if (cls=="Address Band Root" || cls=="Breadcrumb Parent") return true;
    }
    return false;
  }
  public static bool AddressEdit(IntPtr c,IntPtr h,uint pid) {
    return Child(c,h,pid) && IsWindowEnabled(c) && Class(c)=="Edit" && InAddressBand(c,h);
  }
  public static IntPtr[] Controls(IntPtr h,uint pid,bool address) {
    var found=new List<IntPtr>();
    EnumChildWindows(h,(c,_)=>{
      if (Child(c,h,pid) && (address ? (Class(c)=="ToolbarWindow32" && InAddressBand(c,h)) :
          (Class(c)=="Button" && GetDlgCtrlID(c)==1 && IsWindowEnabled(c) &&
           Text(c).Replace("&","")=="Select Folder"))) found.Add(c);
      return true;
    },IntPtr.Zero);
    return found.ToArray();
  }
  public static string Text(IntPtr c) {
    IntPtr result; var s=new StringBuilder(512);
    if(Read(c,13,(IntPtr)s.Capacity,s,2,1500,out result)==IntPtr.Zero) return "";
    return s.ToString();
  }
  public static void SetAddress(IntPtr c,string path) {
    IntPtr result;
    if (Send(c,12,IntPtr.Zero,path,2,3000,out result)==IntPtr.Zero || result==IntPtr.Zero || Text(c)!=path)
      throw new InvalidOperationException();
  }
  // Directed Enter only to the focused address editor. Never a desktop-wide Enter.
  public static void Navigate(IntPtr c) {
    if(!PostMessage(c,256,(IntPtr)13,(IntPtr)0x001c0001) ||
       !PostMessage(c,257,(IntPtr)13,new IntPtr(0xc01c0001L))) throw new InvalidOperationException();
  }
  public static void SelectFolder(IntPtr button) {
    IntPtr result;
    if(Send(button,245,IntPtr.Zero,null,2,5000,out result)==IntPtr.Zero) throw new InvalidOperationException();
  }
}
'@
  $stage = 'native-owner-not-found'
  $apps = @(Get-Process -Name markwriter | Where-Object { $_.Path -ieq $env:MARKWRITER_BINARY })
  if ($apps.Count -ne 1 -or $apps[0].SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { throw 'owner' }
  $app = $apps[0]
  $appId = $app.Id
  $stage = 'native-dialog-not-foreground'
  for ($i=0; $i -lt 240; $i++) {
    $dialog = [SamplePicker]::Dialog($appId)
    if ($dialog -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($dialog -eq [IntPtr]::Zero) { throw 'dialog' }
  $owner = [SamplePicker]::Owner($dialog)
  function Confirm-Dialog {
    if ($app.HasExited) { throw 'owner' }
    return [SamplePicker]::Guard($appId,$dialog,$owner)
  }
  function Get-ExactAddressBar {
    foreach ($bar in [SamplePicker]::Controls($dialog,$appId,$true)) {
      if (Test-Address ([SamplePicker]::Text($bar)) $Path) { return $bar }
      try {
        $current = [Windows.Automation.AutomationElement]::FromHandle($bar).Current
        if ($current.ProcessId -eq $appId -and [IntPtr]$current.NativeWindowHandle -eq $bar -and
            -not $current.IsOffscreen -and (Test-Address $current.Name $Path)) { return $bar }
      } catch [Windows.Automation.ElementNotAvailableException] {}
    }
    return [IntPtr]::Zero
  }
  $stage = 'native-ownership-changed'
  $null = Confirm-Dialog
  $stage = 'native-address-band'
  for ($i=0; $i -lt 80; $i++) {
    $null = Confirm-Dialog
    if ([SamplePicker]::Controls($dialog,$appId,$true).Length -gt 0) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($i -eq 80) { throw 'address band' }
  # Only Alt+D is sent to the foreground, on the isolated hosted desktop.
  # Never send path characters or an unscoped Enter, Escape or confirmation.
  [SamplePicker]::NoModifiers()
  $null = Confirm-Dialog
  [System.Windows.Forms.SendKeys]::SendWait('%d')
  $stage = 'native-address-focus'
  for ($i=0; $i -lt 80; $i++) {
    $edit = Confirm-Dialog
    if ([SamplePicker]::AddressEdit($edit,$dialog,$appId)) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($i -eq 80) { throw 'focus' }
  $stage = 'native-address-set'
  Assert-EmptyDestination
  if ((Confirm-Dialog) -ne $edit -or -not [SamplePicker]::AddressEdit($edit,$dialog,$appId)) { throw 'focus' }
  [SamplePicker]::SetAddress($edit,$Path)
  $stage = 'native-address-submit'
  [SamplePicker]::NoModifiers()
  if ([SamplePicker]::Text($edit) -cne $Path -or -not [SamplePicker]::AddressEdit($edit,$dialog,$appId) -or
      (Confirm-Dialog) -ne $edit) { throw 'focus' }
  [SamplePicker]::Navigate($edit)
  $stage = 'native-address-not-confirmed'
  for ($i=0; $i -lt 150; $i++) {
    $focus = Confirm-Dialog
    if ($focus -ne $edit -and -not [SamplePicker]::AddressEdit($edit,$dialog,$appId)) {
      $address = Get-ExactAddressBar
      if ($address -ne [IntPtr]::Zero) { break }
    }
    Start-Sleep -Milliseconds 100
  }
  if ($i -eq 150) { throw 'address' }
  $stage = 'native-select-folder-button'
  Start-Sleep -Milliseconds 400
  $null = Confirm-Dialog
  $buttons = [SamplePicker]::Controls($dialog,$appId,$false)
  if ($buttons.Length -ne 1) { throw 'button' }
  $stage = 'native-selection-changed'
  Assert-EmptyDestination
  if ((Get-ExactAddressBar) -ne $address -or [SamplePicker]::AddressEdit($edit,$dialog,$appId)) { throw 'address' }
  $again = [SamplePicker]::Controls($dialog,$appId,$false)
  if ($again.Length -ne 1 -or $again[0] -ne $buttons[0]) { throw 'button' }
  [SamplePicker]::NoModifiers()
  $null = Confirm-Dialog
  $stage = 'native-select-folder-click'
  [SamplePicker]::SelectFolder($buttons[0])
  $stage = 'native-dialog-still-visible'
  for ($i=0; $i -lt 100; $i++) {
    if (-not [SamplePicker]::IsWindowVisible($dialog)) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($i -eq 100 -or $app.HasExited) { throw 'close' }
  [Console]::Out.WriteLine('Completed OS dialog: Choose Folder for MarkWriter Samples')
} catch {
  [Console]::Error.WriteLine($stage)
  exit 1
}
