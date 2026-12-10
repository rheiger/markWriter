# Sourced only inside the ordinary-user historical Explorer fixture.
function New-ExplorerWorkspaceIsolation([string]$LocalData) {
  @{ profile = Join-Path $LocalData 'com.markwriter.app';
     archive = Join-Path $LocalData ('markwriter-explorer-isolation-' + [guid]::NewGuid());
     files = [ordered]@{} }
}

function Get-ExplorerWorkspaceFile([string]$Path) {
  try { $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop }
  catch [System.Management.Automation.ItemNotFoundException] { return }
  if ($item -and ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw "Workspace entry is not an ordinary file: $Path"
  }
  $item
}

function Assert-ExplorerWorkspaceUnowned($Processes, [string]$AccountSid, [scriptblock]$ReadSid) {
  foreach ($process in $Processes) {
    if ($process.HasExited) { continue }
    try { $sid = & $ReadSid $process }
    catch {
      if ($process.HasExited) { continue }
      throw "Cannot establish workspace ownership for MarkWriter PID $($process.Id)."
    }
    if (!$sid -or [string]::Equals($sid, $AccountSid, [StringComparison]::OrdinalIgnoreCase)) {
      throw "MarkWriter PID $($process.Id) may share the default workspace. It was left untouched."
    }
  }
}

function Get-ExplorerWorkspaceEvidence($Isolation) {
  [ordered]@{'workspace.json' = Get-WorkspaceRecordEvidence (Join-Path $Isolation.profile 'workspace.json');
             'workspace.previous.json' = Get-WorkspaceRecordEvidence (Join-Path $Isolation.profile 'workspace.previous.json') }
}

function Get-WorkspaceRecordEvidence([string]$Path) {
  try {
    if (Get-ExplorerWorkspaceFile $Path) {
      return @{ present = $true; sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    @{ present = $false; sha256 = $null }
  } catch { @{ present = $null; sha256 = $null; inspectionFailed = $true } }
}

function Suspend-ExplorerWorkspace($Isolation, [scriptblock]$CheckUnowned = {}) {
  & $CheckUnowned
  $profile = Get-Item -LiteralPath $Isolation.profile -Force -ErrorAction SilentlyContinue
  if ($profile -and (!$profile.PSIsContainer -or ($profile.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw 'Default workspace directory is not an ordinary directory.'
  }
  New-Item -ItemType Directory -Path $Isolation.archive | Out-Null
  foreach ($name in 'workspace.json', 'workspace.previous.json') {
    & $CheckUnowned
    $file = Join-Path $Isolation.profile $name
    $hash = $null
    if (Get-ExplorerWorkspaceFile $file) {
      $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
      # A same-volume rename preserves the original file and its ACL.
      [IO.File]::Move($file, (Join-Path $Isolation.archive $name))
    }
    $Isolation.files[$name] = $hash
  }
}

function Restore-ExplorerWorkspace($Isolation, [scriptblock]$CheckUnowned = {}) {
  if (!$Isolation.files.Count -and !(Test-Path -LiteralPath $Isolation.archive)) { return }
  try { $profile = Get-Item -LiteralPath $Isolation.profile -Force -ErrorAction Stop }
  catch [System.Management.Automation.ItemNotFoundException] { $profile = $null }
  if ($profile -and (!$profile.PSIsContainer -or ($profile.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw "Default workspace directory changed; original files are held at $($Isolation.archive)."
  }
  $failures = [Collections.Generic.List[string]]::new()
  foreach ($entry in $Isolation.files.GetEnumerator()) {
    $file = Join-Path $Isolation.profile $entry.Key
    $saved = Join-Path $Isolation.archive $entry.Key
    try {
      & $CheckUnowned
      $current = Get-ExplorerWorkspaceFile $file
      if ($entry.Value) {
        if (!(Get-ExplorerWorkspaceFile $saved)) {
          if ($current -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ceq $entry.Value) { continue }
          throw "Original workspace is missing from the archive and its path: $file"
        }
        if ((Get-FileHash -LiteralPath $saved -Algorithm SHA256).Hash -cne $entry.Value) {
          throw "Original workspace hash changed: $saved"
        }
      }
      if ($current) {
        # A transient foreign writer may already have exited. Preserve every
        # replacement, even if it looks like ordinary fixture output.
        [IO.File]::Move($file, (Join-Path $Isolation.archive ('output-' + [guid]::NewGuid() + '-' + $entry.Key)))
      }
      if ($entry.Value) {
        [IO.File]::Move($saved, $file)
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $entry.Value) {
          throw "Restored workspace hash changed: $file"
        }
      }
    } catch { $failures.Add($_.ToString()) }
  }
  if ($failures.Count) { throw "Could not restore all workspace entries. Recovery files at $($Isolation.archive): $($failures -join ' | ')" }
  if (Test-Path -LiteralPath $Isolation.archive) {
    if (Get-ChildItem -LiteralPath $Isolation.archive -Force) {
      Write-Host "Preserved replacement workspace files at $($Isolation.archive)."
    } else { [IO.Directory]::Delete($Isolation.archive) }
  }
}
