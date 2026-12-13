[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Fresh','Prepare','Baseline','Upgrade','OptIn','Remove','Rollback')][string]$Phase,
    [Parameter(Mandatory)][ValidatePattern('\A(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}\z')][string]$CandidateVersion,
    [ValidateSet('Competing','Unselected')][string]$Scenario = 'Competing',
    [switch]$ConfirmOfflineGuest
)

$baseline = '2.8.2'
if ([version]$CandidateVersion -le [version]$baseline) {
    throw "The candidate must be newer than the $baseline rollback baseline."
}

$ErrorActionPreference = 'Stop'
$machine = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (!$ConfirmOfflineGuest -or $machine.Model -ne 'Virtual Machine' -or
    $machine.Manufacturer -ne 'Microsoft Corporation' -or $os.Caption -notmatch 'Windows 11' -or
    $env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -or @(Get-NetAdapter | Where-Object Status -eq 'Up').Count) {
    throw 'Use only the checkpointed offline Windows 11 x64 Hyper-V guest.'
}
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or
    [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
    throw 'Run from ordinary, non-elevated PowerShell in the signed-in guest desktop.'
}

. "$PSScriptRoot/windows-editor-registration.ps1"
$statePath = Join-Path $PSScriptRoot 'state'
$receiptPath = Join-Path $statePath 'receipt.json'
$profile = Join-Path $statePath 'profile'
$fixture = Join-Path $statePath 'fixture'
$saved = Join-Path $fixture 'Saved-89.md'
$workspace = Join-Path $profile 'workspace.json'
$preserved = Join-Path $statePath 'markwriter-89-unowned.txt'
$install = Join-Path $env:ProgramFiles 'MarkWriter'
$binary = Join-Path $install 'markwriter.exe'
$preview = Join-Path $install 'MarkWriterPreview.dll'
$uninstaller = Join-Path $install 'uninstall.exe'
$unowned = Join-Path $install 'markwriter-89-unowned.txt'
$clsid = '{8360D352-56CE-4C43-A12E-A73CF9D10214}'
$iid = '{8895b1c6-b41f-4c1c-a562-0d564250836f}'
$server = "HKLM:\Software\Classes\CLSID\$clsid\InprocServer32"
$draft = 'mw89draft'

function Get-Hash($Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Read-DefaultValue($Path) {
    $key = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
    if ($key) { $key.GetValue('') }
}
function Assert-MarkWriterClosed {
    if (Get-Process markwriter -ErrorAction SilentlyContinue) {
        throw 'Close MarkWriter and the Explorer Preview pane before continuing.'
    }
}
function Read-Package($Version) {
    $name = "MarkWriter-$Version-windows-x64.exe"
    $path = Join-Path $PSScriptRoot $name
    $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot "manifest-$Version.json") -Raw | ConvertFrom-Json
    if ($manifest.version -cne $Version -or $manifest.asset.name -cne $name -or
        $manifest.source -notmatch '^[a-f0-9]{40}$' -or $manifest.binaryInspection.sha256 -notmatch '^[a-f0-9]{64}$' -or
        (Get-Hash $path) -ne $manifest.asset.sha256) {
        throw "Staged $Version package or provenance does not match its manifest."
    }
    @{ path = $path; version = $Version; source = $manifest.source
       installerSha256 = $manifest.asset.sha256; executableSha256 = $manifest.binaryInspection.sha256 }
}
function Assert-Installed($Package) {
    if ((Get-Hash $binary) -ne $Package.executableSha256 -or
        !(Test-Path -LiteralPath $preview -PathType Leaf) -or
        !(Test-Path -LiteralPath $uninstaller -PathType Leaf) -or (Read-DefaultValue $server) -ine $preview) {
        throw "Installed files or preview registration differ from the $($Package.version) package."
    }
}
function Invoke-ElevatedProcess($Path, $Arguments) {
    $process = Start-Process -FilePath $Path -ArgumentList $Arguments -Verb RunAs -Wait -PassThru
    $process.ExitCode
}
function Invoke-ElevatedFileChange($Command) {
    # Commands are assembled from the fixed synthetic fixture paths only.
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("$Command"))
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $result = Invoke-ElevatedProcess $powershell "-NoProfile -NonInteractive -EncodedCommand $encoded"
    if ($result -ne 0) { throw "Synthetic fixture file operation failed with exit code $result." }
}
function Install-Package($Package) {
    Assert-MarkWriterClosed
    if (!(Test-Path -LiteralPath $binary) -or (Get-Hash $binary) -ne $Package.executableSha256) {
        $exit = Invoke-ElevatedProcess $Package.path '/S'
        if ($exit -ne 0) { throw "Installer $($Package.version) returned $exit." }
    }
    Assert-Installed $Package
}
function Assert-DraftOnDisk {
    $snapshot = Get-Content -LiteralPath $workspace -Raw | ConvertFrom-Json
    $active = $snapshot.documents | Where-Object id -eq $snapshot.activeId
    if (!$active.isDirty -or ([string]$active.content).TrimEnd([char[]]@([char]13, [char]10)) -cne $draft) {
        throw 'The isolated workspace has no matching active dirty draft.'
    }
}
function Exercise-Recovery($Version, [switch]$Seed) {
    Assert-MarkWriterClosed
    $oldProfile = $env:MARKWRITER_PROFILE_DIR
    $env:MARKWRITER_PROFILE_DIR = $profile
    try { $process = Start-Process -FilePath $binary -PassThru }
    finally { $env:MARKWRITER_PROFILE_DIR = $oldProfile }

    Write-Host "In the isolated MarkWriter window confirm About shows $Version, then close About."
    if ($Seed) {
        Write-Host "In the empty editor, type the short draft shown below, then wait two seconds:"
    } else {
        Write-Host 'Confirm the active recovered document still contains exactly this line and shows as unsaved:'
    }
    Write-Host $draft
    if ((Read-Host 'Type the displayed version here to confirm') -cne $Version) { throw 'Version or recovery was not confirmed.' }
    Assert-DraftOnDisk
    $process.Refresh()
    if ($process.HasExited -or $process.Path -ine $binary) { throw 'The exact isolated editor process is no longer available.' }
    # Preserve the verified dirty workspace for the next package rather than discarding it on quit.
    $process.Kill()
    if (!$process.WaitForExit(10000)) { throw 'The isolated editor did not exit.' }
}
function Read-PreviewAssociations {
    foreach ($hive in 'HKLM:', 'HKCU:') {
        foreach ($extension in '.md', '.markdown') {
            $value = Read-DefaultValue "$hive\Software\Classes\SystemFileAssociations\$extension\shellex\$iid"
            if ($value -and $value -ine $clsid) { "$hive/$extension/$value" }
        }
    }
}
function Initialize-PreviewFixture($State) {
    if ($State.PSObject.Properties['competingPreviewRegistrations']) {
        Assert-PreviewAssociations $State
        return
    }
    if (!(Read-PreviewAssociations)) {
        $key = "HKCU:\Software\Classes\SystemFileAssociations\.markdown\shellex\$iid"
        if (Test-Path -LiteralPath $key) { throw 'A preview registration occupies the synthetic fixture slot.' }
        $value = '{' + [guid]::NewGuid().ToString().ToUpperInvariant() + '}'
        New-Item -Path $key -Force | Out-Null
        Set-Item -LiteralPath $key -Value $value
        $State | Add-Member -NotePropertyName syntheticPreviewRegistration -NotePropertyValue $value
    }
    $State | Add-Member -NotePropertyName competingPreviewRegistrations -NotePropertyValue @(Read-PreviewAssociations)
}
function Assert-PreviewAssociations($State) {
    if (((@($State.competingPreviewRegistrations) | Sort-Object) -join '|') -cne
        ((@(Read-PreviewAssociations) | Sort-Object) -join '|')) {
        throw 'An independent or synthetic competing preview registration changed.'
    }
}
function Assert-PreservedFiles($State) {
    if ((Get-Hash $saved) -ne $State.savedSha256 -or (Get-Hash $workspace) -ne $State.workspaceSha256) {
        throw 'The synthetic saved file or isolated workspace changed during the package operation.'
    }
}
function Read-MarkdownChoice($Extension) {
    $root = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$Extension"
    # Treat an unreadable key as a failed observation, never as evidence
    # that a clean account has no explicit choice.
    function Read-ChoiceKey($Path) {
        if (Test-Path -LiteralPath $Path) { Get-ItemProperty -LiteralPath $Path }
    }
    $latest = Read-ChoiceKey "$root\UserChoiceLatest\ProgId"
    $protected = Read-ChoiceKey "$root\UserChoiceLatest"
    $legacy = Read-ChoiceKey "$root\UserChoice"
    $progId = $latest.ProgId
    if (!$progId) { $progId = Read-DefaultValue "$root\UserChoiceLatest\ProgId" }
    if (!$progId) { $progId = $protected.ProgId }
    if ($progId) {
        $hash = if ($latest.Hash) { $latest.Hash } elseif ($protected.Hash) { $protected.Hash }
        return @{ ProgId = $progId; Hash = $hash; Source = 'UserChoiceLatest' }
    }
    if ($legacy.ProgId -and !$legacy.Hash) { throw "Incomplete legacy user choice for $Extension." }
    if ($legacy.ProgId -and $legacy.Hash) {
        return @{ ProgId = $legacy.ProgId; Hash = $legacy.Hash; Source = 'UserChoice' }
    }
}
function Read-EffectiveMarkdownProgId($Extension) {
    if (!('MarkWriter89Shell' -as [type])) {
        Add-Type @'
using System.Runtime.InteropServices;
using System.Text;
public static class MarkWriter89Shell {
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int AssocQueryStringW(uint flags, uint kind, string association, string extra, StringBuilder result, ref uint length);
}
'@
    }
    [uint32]$length = 32768
    $result = [Text.StringBuilder]::new([int]$length)
    # ASSOCSTR_PROGID, with flags 0 to include the user's effective choice.
    $status = [MarkWriter89Shell]::AssocQueryStringW(0, 20, $Extension, $null, $result, [ref]$length)
    if ($status -ne 0) {
        $code = 'HRESULT 0x{0:x8}' -f $status
        if ($code -in 'HRESULT 0x80070483', 'HRESULT 0x80070002') { return $code }
        throw "Shell resolution failed for $Extension with $code."
    }
    $result.ToString()
}
function Get-ExpectedChoice($State, $Extension, $Mode) {
    $choice = Read-MarkdownChoice $Extension
    $effective = Read-EffectiveMarkdownProgId $Extension
    Assert-EditorChoice $State $Extension $Mode $choice $effective
    @{ choice = $choice; effective = $effective }
}
function Observe-ExplorerOpen($State, $Label, $Mode = 'DoubleClick', [switch]$Reverse) {
    $extensions = if ($Reverse) { '.markdown', '.md' } else { '.md', '.markdown' }
    $owner = $null
    $expectMarkWriter = $Mode -in 'OpenWith', 'OptIn'
    if ($expectMarkWriter) { Assert-MarkWriterClosed }
    foreach ($extension in $extensions) {
        $before = Get-ExpectedChoice $State $extension $Mode
        $choice = $before.choice
        $name = "$Label-89-$($extension.TrimStart('.'))$extension"
        $file = Join-Path $fixture $name
        $sentinel = [guid]::NewGuid().ToString('N').Substring(0, 8)
        [IO.File]::WriteAllText($file, "# MarkWriter 89 $Label" + [Environment]::NewLine + $sentinel)
        $hash = Get-Hash $file
        $mtime = (Get-Item -LiteralPath $file).LastWriteTimeUtc.Ticks
        Start-Process explorer.exe -ArgumentList ('/select,"{0}"' -f $file)
        Write-Host "Inspect $name in Explorer > Open with > Choose another app. Do not change the default."
        $listed = (Read-Host 'Type MarkWriter if listed or absent if missing').Trim()
        $expectedList = if ($Label -in 'before-install', 'removed') { 'absent' } else { 'MarkWriter' }
        if ($listed -ine $expectedList) { throw "Unexpected Open With list for $extension during $Label." }
        if ($Mode -eq 'OpenWith') {
            Write-Host 'Select MarkWriter, then Just once. Leave it running for the second file.'
        } else {
            Write-Host "Cancel the chooser, then double-click $name in Explorer."
        }
        $prompt = 'Enter the eight-character code shown in the editor'
        if ($State.scenario -eq 'Unselected' -and !$expectMarkWriter) {
            $prompt += ' or type chooser if Windows asked you to choose an app and you cancelled'
        }
        $answer = (Read-Host $prompt).Trim()
        $chooser = $answer -ieq 'chooser' -and $State.scenario -eq 'Unselected' -and !$expectMarkWriter
        if ((!$chooser -and $answer -ine $sentinel) -or (Get-Hash $file) -ne $hash -or
            (Get-Item -LiteralPath $file).LastWriteTimeUtc.Ticks -ne $mtime) {
            throw 'Explorer did not open the expected unchanged synthetic file.'
        }
        $editor = if ($chooser) { $null } else { (Read-Host 'Type the app name that displayed the code').Trim() }
        $processId = $null
        if (!$chooser -and (!$editor -or $editor -match 'Open With|\A[0-9a-f]{8}\z')) { throw 'An editor name is required.' }
        if ($expectMarkWriter -or $editor -ieq 'MarkWriter') {
            if (!$expectMarkWriter -and $State.scenario -eq 'Competing') { throw 'MarkWriter replaced the competing editor.' }
            $running = @(Get-Process markwriter -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle })
            if ($editor -ine 'MarkWriter' -or $running.Count -ne 1 -or $running[0].Path -ine $binary -or
                ($owner -and ($owner.Id -ne $running[0].Id -or $owner.StartTime -ne $running[0].StartTime))) {
                throw 'Expected the same installed MarkWriter process to display both fixtures.'
            }
            $owner = $running[0]
            $processId = $owner.Id
        } elseif ($State.scenario -eq 'Competing') {
            $key = $extension.TrimStart('.')
            if ($State.editors.$key -and $State.editors.$key -ine $editor) { throw "Another app displayed $extension." }
            $State.editors.$key = $editor
        }
        $after = Get-ExpectedChoice $State $extension $Mode
        if ($after.choice.ProgId -cne $choice.ProgId -or $after.choice.Hash -cne $choice.Hash -or
            $after.choice.Source -cne $choice.Source -or $after.effective -ine $before.effective) {
            throw "Explorer changed the $extension choice."
        }
        $State.operations += @{ phase = $Label; extension = $extension; gesture = $Mode; editor = $editor
                                progId = $choice.ProgId; effective = $before.effective; choiceSource = $choice.Source
                                markWriterListed = $listed -ieq 'MarkWriter'; markWriterPid = $processId
                                chooserCancelled = $chooser; explorerDisplayedExactFixture = !$chooser; fixtureSha256 = $hash }
    }
    if ($owner) {
        Read-Host 'Close MarkWriter normally, then press Enter' | Out-Null
        Assert-MarkWriterClosed
    }
}
function Save-Receipt($State) {
    $temp = "$receiptPath.tmp"
    $State | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $temp -Encoding UTF8
    Move-Item -LiteralPath $temp -Destination $receiptPath -Force
}
function Package-Receipt($Package) {
    @{ version = $Package.version; source = $Package.source
       installerSha256 = $Package.installerSha256; executableSha256 = $Package.executableSha256
       installedPreviewSha256 = Get-Hash $preview }
}

$expectedPrevious = @{ Baseline = 'Prepare'; Upgrade = 'Baseline'; OptIn = 'Upgrade'; Remove = 'Upgrade'; Rollback = 'Remove' }
if ($Phase -in 'Prepare', 'Fresh') {
    if ($Phase -eq 'Fresh' -and ((Test-Path -LiteralPath $statePath) -or (Test-Path -LiteralPath $install))) {
        throw 'Fresh requires an unused staging directory and no existing MarkWriter installation.'
    }
    if (Test-Path -LiteralPath $statePath) {
        Assert-MarkWriterClosed
        $previous = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
        if ($previous.failurePhase -cne 'Prepare' -or $previous.phase) {
            throw 'Existing state is not a failed first Prepare. Preserve it and use the guest checkpoint for a clean restart.'
        }
        $archive = 'state-prepare-failed-' + [guid]::NewGuid().ToString('N')
        Rename-Item -LiteralPath $statePath -NewName $archive
        Write-Host "Preserved the failed Prepare receipt in $archive."
    }
    $package = if ($Phase -eq 'Fresh') { Read-Package $CandidateVersion } else { Read-Package $baseline }
    New-Item -ItemType Directory -Path $statePath, $fixture, $profile | Out-Null
    $state = @{ schemaVersion = 2; scenario = $Scenario; phase = ''; os = $os.Caption; build = $os.BuildNumber; architecture = 'x64'
                candidateVersion = $CandidateVersion; passed = $false; operations = @()
                original = @{ md = $null; markdown = $null }; editors = @{ md = $null; markdown = $null } }
} else {
    $state = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
    if ($state.schemaVersion -ne 2 -or $state.scenario -ne $Scenario) { throw 'Use the original scenario and a current receipt.' }
    if ($Scenario -eq 'Competing') { $expectedPrevious['Remove'] = 'OptIn' }
    if ($state.phase -cne $expectedPrevious[$Phase]) { throw "Expected the previous phase to be $($expectedPrevious[$Phase])." }
    if ($state.candidateVersion -cne $CandidateVersion) {
        throw 'Use the candidate version recorded by Prepare. Start from the guest checkpoint to test a different candidate.'
    }
}

try {
    if ($Phase -ne 'OptIn') {
        foreach ($extension in '.md', '.markdown') {
            $before = Get-ExpectedChoice $state $extension 'DoubleClick'
            $state.operations += @{ phase = "before-$Phase"; extension = $extension
                                    progId = $before.choice.ProgId; effective = $before.effective }
        }
    }
    switch ($Phase) {
        Fresh {
            Observe-ExplorerOpen $state 'before-install'
            Install-Package $package
            $state.candidate = Package-Receipt $package
            Assert-EditorRegistration $binary $true
            Observe-ExplorerOpen $state 'fresh'
            Observe-ExplorerOpen $state 'fresh-once' 'OpenWith'
            $state.passed = $true
        }
        Prepare {
            Install-Package $package
            $state.baseline = Package-Receipt $package
            [IO.File]::WriteAllText($saved, '# MarkWriter 89 preserved saved file')
            $state.savedSha256 = Get-Hash $saved
            Exercise-Recovery $baseline -Seed
            $state.workspaceSha256 = Get-Hash $workspace
            Write-Host 'Keep the original choices for both extensions and run Baseline.'
        }
        Baseline {
            Assert-PreservedFiles $state
            Initialize-PreviewFixture $state
            Observe-ExplorerOpen $state 'baseline'
        }
        Upgrade {
            $package = Read-Package $CandidateVersion
            if ($state.candidate) {
                Assert-MarkWriterClosed
                Assert-Installed $package
                if ($state.failurePhase -cne 'Upgrade' -or $state.candidate.installerSha256 -ne $package.installerSha256 -or
                    $state.candidate.executableSha256 -ne $package.executableSha256 -or
                    $state.candidate.installedPreviewSha256 -ne (Get-Hash $preview)) {
                    throw 'The recorded upgrade cannot safely be resumed.'
                }
                Assert-PreservedFiles $state
            } else {
                Install-Package $package
                Assert-PreservedFiles $state
                $state | Add-Member -NotePropertyName candidate -NotePropertyValue (Package-Receipt $package)
            }
            Exercise-Recovery $CandidateVersion
            $state.workspaceSha256 = Get-Hash $workspace
            Assert-PreviewAssociations $state
            Assert-EditorRegistration $binary $true
            Observe-ExplorerOpen $state 'upgraded'
            Observe-ExplorerOpen $state 'upgrade-once' 'OpenWith' -Reverse
        }
        OptIn {
            if ($Scenario -ne 'Competing') { throw 'Use the competing-editor run for the reversible Settings switch.' }
            Assert-MarkWriterClosed
            Assert-PreservedFiles $state
            Assert-Installed $state.candidate
            Observe-ExplorerOpen $state 'opt-in' 'OptIn'
            Observe-ExplorerOpen $state 'opt-in-reverse' 'OptIn' -Reverse
            Write-Host 'Restore the two original editors in Settings before running Remove.'
        }
        Remove {
            Assert-MarkWriterClosed
            if ((Get-Hash $binary) -ne $state.candidate.executableSha256 -or
                (Get-Hash $preview) -ne $state.candidate.installedPreviewSha256 -or (Read-DefaultValue $server) -ine $preview) {
                throw 'The exact candidate must be present before the blocked uninstall.'
            }
            if ((Test-Path -LiteralPath $unowned) -or (Test-Path -LiteralPath $preserved)) { throw 'The unowned fixture name is already in use.' }
            [IO.File]::WriteAllText($preserved, 'MarkWriter 89 synthetic unowned file')
            $unownedHash = Get-Hash $preserved
            $from = $preserved.Replace("'", "''")
            $to = $unowned.Replace("'", "''")
            Invoke-ElevatedFileChange "Copy-Item -LiteralPath '$from' -Destination '$to' -ErrorAction Stop"
            $lock = [IO.File]::Open($preview, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
            try {
                $blockedExit = Invoke-ElevatedProcess $uninstaller '/S'
                if ((Get-Hash $binary) -ne $state.candidate.executableSha256 -or
                    (Get-Hash $preview) -ne $state.candidate.installedPreviewSha256 -or
                    !(Test-Path -LiteralPath $uninstaller) -or (Read-DefaultValue $server) -ine $preview -or
                    (Get-Hash $unowned) -ne $unownedHash) { throw 'The lock did not block removal while preserving exact files and registration.' }
                Assert-PreservedFiles $state
                Assert-PreviewAssociations $state
            } finally { $lock.Dispose() }
            Observe-ExplorerOpen $state 'blocked'

            Assert-MarkWriterClosed
            $removedExit = Invoke-ElevatedProcess $uninstaller '/S'
            if ((Test-Path -LiteralPath $binary) -or (Test-Path -LiteralPath $preview) -or
                (Test-Path -LiteralPath $uninstaller) -or (Test-Path -LiteralPath $server) -or
                (Get-Hash $unowned) -ne $unownedHash) {
                throw 'The removal retry did not remove only the owned installation.'
            }
            Assert-EditorRegistration $binary $false
            Assert-PreservedFiles $state
            Assert-PreviewAssociations $state
            Observe-ExplorerOpen $state 'removed'
            # Older installers require an empty install path after a complete removal.
            Invoke-ElevatedFileChange "Remove-Item -LiteralPath '$to' -ErrorAction Stop"
            if ((Get-Hash $preserved) -ne $unownedHash) { throw 'The preserved synthetic fixture changed.' }
            $state | Add-Member -NotePropertyName unownedSha256 -NotePropertyValue $unownedHash
            $state | Add-Member -NotePropertyName uninstallerExitCodes -NotePropertyValue @{
                blocked = $blockedExit; retry = $removedExit
            }
        }
        Rollback {
            $package = Read-Package $baseline
            Install-Package $package
            Assert-PreservedFiles $state
            if ((Get-Hash $preserved) -ne $state.unownedSha256 -or (Get-Hash $preview) -ne $state.baseline.installedPreviewSha256) {
                throw 'Rollback did not preserve the unrelated file or restore the baseline preview binary.'
            }
            Assert-PreviewAssociations $state
            Observe-ExplorerOpen $state 'rolled-back'
            Exercise-Recovery $baseline
            Write-Host 'In the existing Explorer fixture folder, select Saved-89.md and enable the Preview pane.'
            $seenPreview = (Read-Host 'Paste the heading shown in the pane, or press Enter if no heading appears')
            $state | Add-Member -NotePropertyName rolledBackPreviewVisible -NotePropertyValue (
                $seenPreview -ceq 'MarkWriter 89 preserved saved file')
            Write-Host 'Close the Explorer Preview pane after recording the separate observation.'
            if ((Get-Hash $saved) -ne $state.savedSha256) { throw 'Recovery changed the synthetic saved file.' }
            $state.passed = $true
        }
    }
    $state.phase = $Phase
    if ($state.PSObject.Properties['failurePhase']) { $state.PSObject.Properties.Remove('failurePhase') }
    Save-Receipt $state
    Write-Host "Recorded $Phase in $receiptPath."
} catch {
    $state.passed = $false
    $state | Add-Member -NotePropertyName failurePhase -NotePropertyValue $Phase -Force
    Save-Receipt $state
    throw
}
