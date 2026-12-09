$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Windows installer UI acceptance requires a disposable hosted Windows desktop.'
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class InstallerButton {
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetExitCodeProcess(
        Microsoft.Win32.SafeHandles.SafeProcessHandle process, out uint exitCode);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr button);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@

function Invoke-InstallWizard([string]$File, [string]$Action) {
    $process = Start-Process -FilePath $File -PassThru
    $desktop = [System.Windows.Automation.AutomationElement]::RootElement
    $dialog = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, '#32770')
    $tree = [System.Windows.Automation.TreeScope]
    $condition = [System.Windows.Automation.Condition]::TrueCondition
    $lastPage = ''
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    while ([DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 300
        foreach ($window in $desktop.FindAll($tree::Children, $dialog)) {
            if ($window.Current.IsOffscreen) { continue }
            $windowId = $window.Current.ProcessId
            if ($windowId -ne $process.Id) {
                # NSIS launches its ordinary uninstaller UI from a temporary copy.
                $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$windowId"
                if (!$owner -or $owner.ParentProcessId -ne $process.Id) { continue }
            }
            $controls = @($window.FindAll($tree::Descendants, $condition) | Where-Object { !$_.Current.IsOffscreen })
            $names = @($controls | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique)
            if ($Action -in @('upgrade','repair','recover stranded uninstaller') -and ($names -match 'Uninstall before installing|Unable to uninstall|Do not uninstall|Choose the maintenance')) {
                throw "Upgrade offered the previous uninstall workflow: $names"
            }
            # Standard dialogs use IDNO (7) for the safe downgrade decision.
            $buttonId = if ($Action -eq 'decline downgrade') { 7 } else { 1 }
            $next = [InstallerButton]::GetDlgItem([IntPtr]$window.Current.NativeWindowHandle, $buttonId)
            if (!$next -or ![InstallerButton]::IsWindowEnabled($next)) { continue }
            $button = $controls | Where-Object { $_.Current.NativeWindowHandle -eq $next.ToInt32() } | Select-Object -First 1
            if (!$button) { continue }
            $label = $button.Current.Name.Replace('&','').Trim()
            if ($Action -eq 'decline downgrade') {
                if ($label -ne 'No' -or $names -notcontains "Replace MarkWriter 99.0.0 with the older version ${version}?") {
                    throw "Missing downgrade confirmation and No button: $names"
                }
            } elseif ($label -notin @('Next >','Next','Install','Finish','Uninstall','Close')) {
                throw "Unexpected $Action dialog '$($window.Current.Name)': $names"
            }
            $page = ($names -join '|')
            if ($page -eq $lastPage) { continue }
            $lastPage = $page
            if ($label -eq 'Finish') {
                $launch = $controls | Where-Object { $_.Current.Name.Replace('&','') -match '^Run MarkWriter' } | Select-Object -First 1
                if (!$launch) { throw "Cannot identify launch checkbox on the finish page: $names" }
                $toggle = $launch.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
                if ($toggle.Current.ToggleState -eq 'On') { $toggle.Toggle() }
                if ($toggle.Current.ToggleState -ne 'Off') { throw 'Could not leave MarkWriter closed.' }
            }
            if ($Action -eq 'uninstall' -and $label -eq 'Uninstall') {
                $deleteData = $controls | Where-Object { $_.Current.Name -match 'delete.*data' } | Select-Object -First 1
                if (!$deleteData -or $deleteData.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne 'Off') {
                    throw "Uninstall did not default to preserving user data: $names"
                }
            }
            $receipt.pages.Add(@{ action = $Action; window = $window.Current.Name; button = $label; visibleText = $names })
            Write-Host "$Action wizard: $label"
            # Dispatch the observed button's BN_CLICKED command. The finish
            # page moves focus to a checkbox when choosing to leave the app closed.
            # Keep an OS handle before posting the terminal command. Looking up an
            # exited process by PID can yield an empty PowerShell ExitCode.
            $wizard = [Diagnostics.Process]::GetProcessById($windowId)
            $wizardHandle = $wizard.SafeHandle
            $ownerWindow = [IntPtr]$window.Current.NativeWindowHandle
            if (![InstallerButton]::PostMessageW($ownerWindow, 0x0111, [IntPtr]$buttonId, $next)) { throw "Cannot invoke $label" }
            if ($label -in @('Finish','Close','No')) {
                # Wait on the process that owns the wizard. For uninstall this
                # is NSIS's temporary child, independently of its launcher.
                if (!$wizard.WaitForExit(15000)) { throw "$Action window owner $windowId still running after $label." }
                $expectedExit = if ($Action -eq 'decline downgrade') { 1 } else { 0 }
                [uint32]$code = 0
                if (![InstallerButton]::GetExitCodeProcess($wizardHandle, [ref]$code)) { throw "Cannot read $Action process exit code." }
                if ($code -ne $expectedExit) { throw "$Action exited with $code, expected $expectedExit." }
                $wizard.Dispose()
                return
            }
            $wizard.Dispose()
            break
        }
    }
    throw "Timed out in the $Action wizard. Last observed page: $lastPage"
}

# Regression baseline: the public release whose interactive uninstaller stranded its image.
$baseline = @{
    version = '2.33.3'
    packageSha256 = '98108a102e91dafd38f2824dfeb3aefac705980174c2ba600df3d3a25076fddd'
    executableSha256 = 'cf68be313a4e80e85733acb9877241d8da5a860d79cd45dbf61bb43b9508346b'
}
$version = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
if ([version]$version -le [version]$baseline.version) { throw 'Interactive acceptance requires an upgrade.' }
$installer = (Get-Item "src-tauri/target/release/bundle/nsis/MarkWriter_${version}_x64-setup.exe").FullName
$dir = Join-Path $env:ProgramFiles 'MarkWriter'
$binary = Join-Path $dir 'markwriter.exe'
$uninstaller = Join-Path $dir 'uninstall.exe'
$arp = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MarkWriter'
if ((Test-Path -LiteralPath $dir) -or (Test-Path -LiteralPath $arp)) { throw 'Expected a fresh disposable desktop.' }
$asset = "MarkWriter-$($baseline.version)-windows-x64.exe"
$previous = Join-Path $env:RUNNER_TEMP $asset
$profile = Join-Path $env:LOCALAPPDATA 'com.markwriter.app'
$sentinel = Join-Path $profile "pi-upgrade-$([guid]::NewGuid()).txt"
$receipt = [ordered]@{
    passed = $false
    source = $env:GITHUB_SHA
    os = [Environment]::OSVersion.VersionString
    previous = $baseline
    candidate = @{ version = $version; assetSha256 = (Get-FileHash $installer).Hash }
    pages = [Collections.Generic.List[object]]::new()
}
try {
    Invoke-WebRequest "https://github.com/rheiger/markWriter/releases/download/v$($baseline.version)/$asset" -OutFile $previous -MaximumRetryCount 3
    if ((Get-FileHash $previous).Hash -ne $baseline.packageSha256) { throw 'Previous installer hash mismatch.' }
    $seed = Start-Process $previous -ArgumentList '/S' -Wait -PassThru
    if ($seed.ExitCode -ne 0 -or (Get-FileHash $binary).Hash -ne $baseline.executableSha256 -or
        (Get-ItemProperty -LiteralPath $arp).DisplayVersion -ne $baseline.version) { throw 'Previous machine package not installed.' }
    $releasedUninstaller = Join-Path $env:RUNNER_TEMP 'MarkWriter-2.33.3-uninstaller.bin'
    Copy-Item -LiteralPath $uninstaller -Destination $releasedUninstaller
    $releasedHash = (Get-FileHash $releasedUninstaller).Hash
    if ($releasedHash -ne '67ce46541dd8bb8e7043e66e1272e181f1581a7b2f3eceb4f4e69d3f6ce4ce4d') { throw "Unexpected v2.33.3 uninstall.exe digest: $releasedHash" }
    New-Item -ItemType Directory -Force $profile | Out-Null
    Set-Content -LiteralPath $sentinel -Value 'Preserve this user profile' -NoNewline
    $userHash = (Get-FileHash $sentinel).Hash
    Invoke-InstallWizard $installer 'upgrade'
    $registered = Get-ItemProperty -LiteralPath $arp
    $built = 'src-tauri/target/release/markwriter.exe'
    if ($registered.DisplayVersion -ne $version -or $registered.UninstallString -ne ('"' + $uninstaller + '"') -or
        !(Test-Path -LiteralPath $uninstaller -PathType Leaf) -or (Get-FileHash $binary).Hash -ne (Get-FileHash $built).Hash -or
        (Get-FileHash "$dir/MarkWriterPreview.dll").Hash -ne (Get-FileHash 'src-tauri/windows/MarkWriterPreview.dll').Hash -or
        (Get-FileHash $sentinel).Hash -ne $userHash) { throw 'Upgrade did not install the exact expected package and preserve user data.' }
    # A previous failed cleanup may have left the app registered without its
    # uninstaller. Repair must restore it without a browse or uninstall prompt.
    Move-Item -LiteralPath $uninstaller -Destination (Join-Path $env:RUNNER_TEMP 'prior-MarkWriter-uninstaller.exe')
    Invoke-InstallWizard $installer 'repair'
    if (!(Test-Path -LiteralPath $uninstaller -PathType Leaf) -or (Get-FileHash $sentinel).Hash -ne $userHash) {
        throw 'Repair did not restore the missing uninstaller and preserve user data.'
    }
    # Exercise the default-safe downgrade decision with a disposable ARP value.
    Set-ItemProperty -LiteralPath $arp -Name DisplayVersion -Value '99.0.0'
    try {
        Invoke-InstallWizard $installer 'decline downgrade'
        if ((Get-ItemProperty -LiteralPath $arp).DisplayVersion -ne '99.0.0' -or
            (Get-FileHash $binary).Hash -ne (Get-FileHash $built).Hash -or (Get-FileHash $sentinel).Hash -ne $userHash) {
            throw 'Declining a downgrade changed the installation or profile.'
        }
    } finally { Set-ItemProperty -LiteralPath $arp -Name DisplayVersion -Value $version }
    Invoke-InstallWizard ($registered.UninstallString.Trim('"')) 'uninstall'
    $marker = [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\Software\markwriter\MarkWriter', 'ProtectedInstall', $null)
    if ($null -ne $marker -or (Test-Path -LiteralPath $dir) -or (Test-Path -LiteralPath $arp) -or (Get-FileHash $sentinel).Hash -ne $userHash) {
        throw 'Final uninstall must remove its own image, installed directory and uninstall registration and preserve the profile.'
    }
    # Model a prior uninstall with neither Programs and Features registration
    # nor an ownership marker. Unknown and mixed contents must stay untouched.
    New-Item -ItemType Directory $dir | Out-Null
    Copy-Item -LiteralPath $releasedUninstaller -Destination $uninstaller
    $unowned = Join-Path $dir 'unrelated.txt'
    Set-Content -LiteralPath $unowned -Value 'Retain this unrelated file' -NoNewline
    $unownedHash = (Get-FileHash $unowned).Hash
    $refused = Start-Process $installer -ArgumentList '/S' -Wait -PassThru
    if (!$refused.ExitCode -or (Get-FileHash $unowned).Hash -ne $unownedHash -or
        (Get-FileHash $uninstaller).Hash -ne $releasedHash -or (Test-Path $binary)) {
        throw 'Unmarked folder with mixed contents must be preserved intact.'
    }
    Remove-Item -LiteralPath $unowned
    $changed = [IO.File]::ReadAllBytes($releasedUninstaller)
    $changed[100] = $changed[100] -bxor 1
    [IO.File]::WriteAllBytes($uninstaller, $changed)
    $unknownHash = (Get-FileHash $uninstaller).Hash
    $refused = Start-Process $installer -ArgumentList '/S' -Wait -PassThru
    if (!$refused.ExitCode -or (Get-FileHash $uninstaller).Hash -ne $unknownHash -or (Test-Path $binary)) {
        throw 'An unrecognized uninstaller must remain untouched.'
    }
    Copy-Item -LiteralPath $releasedUninstaller -Destination $uninstaller -Force
    Invoke-InstallWizard $installer 'recover stranded uninstaller'
    if ((Get-ItemProperty -LiteralPath $arp).DisplayVersion -ne $version -or
        (Get-FileHash $binary).Hash -ne (Get-FileHash $built).Hash -or (Get-FileHash $sentinel).Hash -ne $userHash) {
        throw 'Setup did not recover the original stranded v2.33.3 uninstaller and preserve the profile.'
    }
    $removed = Start-Process $uninstaller -ArgumentList '/S' -Wait -PassThru
    if ($removed.ExitCode -or (Test-Path $dir) -or (Test-Path $arp)) { throw 'Recovered installation did not uninstall cleanly.' }
    $receipt.stranded = @{ releasedUninstallerSha256 = $releasedHash; mixedFilesPreserved = $true; unknownDigestPreserved = $true }
    $receipt.passed = $true
} catch {
    $receipt.error = $_.ToString()
    throw
} finally {
    $receipt | ConvertTo-Json -Depth 8 | Set-Content 'package-acceptance-results/windows-interactive-upgrade.json'
    if (Test-Path -LiteralPath $sentinel) { Remove-Item -LiteralPath $sentinel }
}
