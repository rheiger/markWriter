[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('SeedCandidate','Rollback','ReturnCandidate')][string]$Phase,
    [Parameter(Mandatory)][string]$Installer
)

$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Use a disposable hosted Windows runner.'
}
$install = Join-Path $env:ProgramFiles 'MarkWriter'
$binary = Join-Path $install 'markwriter.exe'
$preview = Join-Path $install 'MarkWriterPreview.dll'
$uninstaller = Join-Path $install 'uninstall.exe'
$package = (Get-Item -LiteralPath $Installer).FullName
if ($env:MARKWRITER_BINARY -ine $binary -or (Get-Process markwriter -ErrorAction SilentlyContinue)) {
    throw 'Use the ordinary machine installation after the exact installed tests have closed.'
}
if ($Phase -eq 'SeedCandidate') {
    # The previous lifecycle fixture can leave a verified idle COM host loaded.
    # Retire only its recorded processes, matching image, PID, session, start and DLL.
    $hosts = Join-Path $PSScriptRoot '../package-acceptance-results/windows-rollback-explorer.json.hosts.json'
    $fixtureImage = Join-Path $env:WINDIR 'System32\prevhost.exe'
    foreach ($identity in @(Get-Content -Raw -LiteralPath $hosts | ConvertFrom-Json)) {
        if (!$identity) { continue }
        $process = Get-Process -Id $identity.id -ErrorAction SilentlyContinue
        if (!$process -or $process.Path -ine $fixtureImage -or $process.SessionId -ne $identity.session -or
            $process.StartTime.ToUniversalTime().Ticks -ne $identity.start) { continue }
        if (!($process.Modules | Where-Object { $_.FileName -ieq $preview })) { continue }
        $process.Kill()
        if (!$process.WaitForExit(5000)) { throw 'Owned Explorer lifecycle fixture host did not exit.' }
    }
}
if ($Phase -ne 'ReturnCandidate') {
    # The documented rollback removes the previous machine installation
    # without opting into application data deletion, then installs the release.
    $removed = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
    if ($removed.ExitCode -ne 0 -or (Test-Path -LiteralPath $uninstaller) -or (Test-Path -LiteralPath $binary)) {
        throw "The preceding MarkWriter package did not uninstall in $Phase."
    }
}
$installed = Start-Process -FilePath $package -ArgumentList '/S' -Wait -PassThru
if ($installed.ExitCode -ne 0 -or !(Test-Path -LiteralPath $binary) -or !(Test-Path -LiteralPath $uninstaller)) {
    throw "Ordinary MarkWriter installer failed in $Phase ($($installed.ExitCode))."
}
