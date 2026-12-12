$ErrorActionPreference='Stop'
$packageVersion=(Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
$installer=(Get-Item -LiteralPath "src-tauri/target/release/bundle/nsis/MarkWriter_${packageVersion}_x64-setup.exe").FullName
& $env:MARKWRITER_GSUDO --integrity Medium pwsh -NoProfile -File "$PSScriptRoot/legacy-windows-fixture.ps1" -Phase Seed
if($LASTEXITCODE){throw 'Could not prepare the legacy installation fixture'}
$destination=Join-Path $env:ProgramFiles 'MarkWriter'
# Exercise the default elevated machine install, without /D.
$installation=Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
if($installation.ExitCode -ne 0){throw "NSIS installation failed ($($installation.ExitCode))"}
$binary=Join-Path $destination 'markwriter.exe'
if(!(Test-Path -LiteralPath $binary -PathType Leaf)){throw 'Default Program Files executable not found'}
$builtPreview=Join-Path $PSScriptRoot '../src-tauri/windows/MarkWriterPreview.dll'
$installedPreview=Join-Path $destination 'MarkWriterPreview.dll'
if((Get-FileHash -LiteralPath $installedPreview).Hash -ne (Get-FileHash -LiteralPath $builtPreview).Hash){
 throw 'Installed Explorer handler differs from the bundled build.'
}
& $env:MARKWRITER_GSUDO --integrity Medium pwsh -NoProfile -File "$PSScriptRoot/legacy-windows-fixture.ps1" -Phase Verify
if($LASTEXITCODE){
 # Diagnose the same elevated helper without masking a failed installer handoff.
 $cleanupLog=Join-Path $env:RUNNER_TEMP 'markwriter-elevated-cleanup.txt'
 $diagnostic=Start-Process -FilePath $binary -ArgumentList '--installer-cleanup' -RedirectStandardError $cleanupLog -Wait -PassThru
 Write-Host "Elevated cleanup retry exit code: $($diagnostic.ExitCode)"
 Get-Content -LiteralPath $cleanupLog
 & $env:MARKWRITER_GSUDO --integrity Medium pwsh -NoProfile -File "$PSScriptRoot/legacy-windows-fixture.ps1" -Phase Verify
 throw 'Legacy installation migration failed during setup'
}
# The same signed-off installer must support an in-place repair.
$repair=Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
if($repair.ExitCode -ne 0 -or !(Test-Path -LiteralPath "$destination/uninstall.exe")){
 throw 'Repeated setup did not leave a usable installation and uninstaller.'
}
# The scheduled task runs the installed helper in Session 0, where there is
# no interactive Explorer shell. Setup must defer the user check in this
# case, rather than report that a migration failed.
$taskName = "MarkWriterInstallerCleanup-$([guid]::NewGuid())"
$action = New-ScheduledTaskAction -Execute $binary -Argument '--installer-cleanup'
try {
 Register-ScheduledTask -TaskName $taskName -Action $action -User 'SYSTEM' -RunLevel Highest | Out-Null
 $initialRun = (Get-ScheduledTaskInfo -TaskName $taskName).LastRunTime
 Start-ScheduledTask -TaskName $taskName
 $deadline = [DateTime]::UtcNow.AddSeconds(45)
 do {
  Start-Sleep -Milliseconds 250
  $result = Get-ScheduledTaskInfo -TaskName $taskName
  if ($result.LastRunTime -ne $initialRun -and (Get-ScheduledTask -TaskName $taskName).State -eq 'Ready') {
   break
  }
 } while ([DateTime]::UtcNow -lt $deadline)
 if ($result.LastRunTime -eq $initialRun -or (Get-ScheduledTask -TaskName $taskName).State -ne 'Ready' -or $result.LastTaskResult -ne 3) {
  throw "Setup cleanup did not defer in Session 0 (task result $($result.LastTaskResult))."
 }
 Write-Host 'Installed cleanup deferred without an interactive Explorer shell.'
} finally {
 if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
 }
}
$profile=Join-Path $env:RUNNER_TEMP 'markwriter-profile'
New-Item -ItemType Directory -Force $profile | Out-Null
icacls $profile /grant "${env:USERNAME}:(OI)(CI)M" | Out-Null
"MARKWRITER_BINARY=$binary" >> $env:GITHUB_ENV
"MARKWRITER_PROFILE_DIR=$profile" >> $env:GITHUB_ENV
$webview=$env:MARKWRITER_WEBVIEW_RUNTIME
if(-not $webview -or -not (Test-Path -LiteralPath $webview)){throw 'Resolved WebView2 runtime not found'}
# Restrict test processes on this disposable runner; loopback remains available to
# the external driver. No firewall or WebView security protection is disabled.
function Add-MarkWriterTestRestriction([string]$program) {
 # Avoid unspecified/broadcast endpoints and the unsupported IPv6 /0 prefix.
 # Two /1 prefixes still cover every IPv6 destination; IPv4 loopback is retained.
 foreach($address in @('0.0.0.1-126.255.255.255','128.0.0.0-255.255.255.254','::/1','8000::/1')){
  Write-Host "Restricting $program to offline test: $address"
  New-NetFirewallRule -DisplayName ('MarkWriter offline package test '+[guid]::NewGuid()) -Direction Outbound -Action Block -Program $program -RemoteAddress $address | Out-Null
 }
}
# WebView stays restricted throughout. Only the native checker needs public
# access, before the ordinary offline suite applies its additional restriction.
Add-MarkWriterTestRestriction $webview
try {
 $env:MARKWRITER_BINARY = $binary
 & $env:MARKWRITER_GSUDO --integrity Medium pwsh -NoProfile -Command "node tools/installed-package-acceptance.mjs --update-online"
 if ($LASTEXITCODE) { throw 'Installed online update discovery failed' }
} finally {
 Add-MarkWriterTestRestriction $binary
}
