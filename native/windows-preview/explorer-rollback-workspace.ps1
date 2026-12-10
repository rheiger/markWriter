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

function Suspend-ExplorerWorkspace($Isolation) {
  $profile = Get-Item -LiteralPath $Isolation.profile -Force -ErrorAction SilentlyContinue
  if ($profile -and (!$profile.PSIsContainer -or ($profile.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw 'Default workspace directory is not an ordinary directory.'
  }
  New-Item -ItemType Directory -Path $Isolation.archive | Out-Null
  foreach ($name in 'workspace.json', 'workspace.previous.json') {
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

function Restore-ExplorerWorkspace($Isolation) {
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
      if ($entry.Value -and (Get-FileHash -LiteralPath $saved -Algorithm SHA256).Hash -cne $entry.Value) {
        throw "Original workspace hash changed: $saved"
      }
      if (Get-ExplorerWorkspaceFile $file) {
        [IO.File]::Move($file, (Join-Path $Isolation.archive ('fixture-' + $entry.Key)))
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
    foreach ($name in 'fixture-workspace.json', 'fixture-workspace.previous.json') {
      $fixture = Join-Path $Isolation.archive $name
      if (Get-ExplorerWorkspaceFile $fixture) { Remove-Item -LiteralPath $fixture }
    }
    [IO.Directory]::Delete($Isolation.archive)
  }
}
