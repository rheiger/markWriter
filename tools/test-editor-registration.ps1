# Cross-platform synthetic fixtures only. Never open a real registry hive.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/windows-editor-registration.ps1"

function Expect-Rejection([scriptblock]$Exercise, [string]$Pattern) {
    try { & $Exercise }
    catch {
        if ($_.Exception.Message -notmatch $Pattern) { throw }
        return
    }
    throw "Expected a failed check matching $Pattern."
}

class SyntheticKey {
    [hashtable]$Values
    SyntheticKey([hashtable]$values) { $this.Values = $values }
    [string[]]GetValueNames() { return @($this.Values.Keys) }
    [object]GetValue([string]$name) { return $this.Values[$name] }
}

$binary = 'C:\Program Files\MarkWriter\markwriter.exe'
$command = '"C:\Program Files\MarkWriter\markwriter.exe" --open-from-shell "%1"'
$registry = @{
    'HKLM:\Software\RegisteredApplications' = @{ 'MarkWriter' = 'Software\MarkWriter\Capabilities' }
    'HKLM:\Software\MarkWriter\Capabilities' = @{ 'ApplicationName' = 'MarkWriter' }
    'HKLM:\Software\MarkWriter\Capabilities\FileAssociations' = @{ '.md' = 'MarkWriter.Markdown'; '.markdown' = 'MarkWriter.Markdown' }
    'HKLM:\Software\Classes\MarkWriter.Markdown\shell\open\command' = @{ '' = $command }
    'HKLM:\Software\Classes\Applications\markwriter.exe\shell\open\command' = @{ '' = $command }
    'HKLM:\Software\Classes\Applications\markwriter.exe\SupportedTypes' = @{ '.md' = ''; '.markdown' = '' }
    'HKLM:\Software\Classes\.md\OpenWithProgids' = @{ 'MarkWriter.Markdown' = '' }
    'HKLM:\Software\Classes\.markdown\OpenWithProgids' = @{ 'MarkWriter.Markdown' = '' }
}
$readFixture = {
    param($LiteralPath)
    if ($registry.ContainsKey($LiteralPath)) { [SyntheticKey]::new($registry[$LiteralPath]) }
}
Assert-EditorRegistration $binary $true $readFixture
foreach ($path in @($registry.Keys)) {
    $item = $registry[$path]
    $registry.Remove($path)
    Expect-Rejection { Assert-EditorRegistration $binary $true $readFixture } 'Missing or incorrect'
    $registry[$path] = $item
}
$registry = @{ 'HKLM:\Software\Classes\.markdown' = @{ '' = 'Another.Editor' } }
Assert-EditorRegistration $binary $false $readFixture
$registry['HKLM:\Software\Classes\.markdown\OpenWithProgids'] = @{ 'MarkWriter.Markdown' = '' }
Expect-Rejection { Assert-EditorRegistration $binary $false $readFixture } 'Removal left'

$state = @{ scenario = 'Unselected'; original = @{ md = $null; markdown = $null } }
$chosen = @{ ProgId = 'MarkWriter.Markdown'; Hash = 'synthetic' }
$competing = @{ ProgId = 'Other.Editor'; Hash = 'synthetic' }
Assert-EditorChoice $state '.md' 'DoubleClick' $null 'MarkWriter.Markdown'
Expect-Rejection { Assert-EditorChoice $state '.md' 'DoubleClick' $chosen 'MarkWriter.Markdown' } 'Unexpected user choice'
$state.scenario = 'Competing'
Assert-EditorChoice $state '.md' 'DoubleClick' $competing 'Other.Editor'
Assert-EditorChoice $state '.markdown' 'OpenWith' @{ ProgId = 'Third.Editor' } 'Third.Editor'
$state = $state | ConvertTo-Json | ConvertFrom-Json
Assert-EditorChoice $state '.markdown' 'OptIn' $chosen 'MarkWriter.Markdown'
Expect-Rejection { Assert-EditorChoice $state '.md' 'OptIn' $competing 'Other.Editor' } 'Select MarkWriter'
Expect-Rejection { Assert-EditorChoice $state '.markdown' 'DoubleClick' $competing 'Other.Editor' } 'changed'
Expect-Rejection { Assert-EditorChoice $state '.md' 'OpenWith' $competing 'MarkWriter.Markdown' } 'competing editor'
Expect-Rejection { Assert-EditorChoice $state '.md' 'DoubleClick' $chosen 'MarkWriter.Markdown' } 'competing editor'
if (($state | ConvertTo-Json) -match 'synthetic') { throw 'Protected hash leaked into the public receipt.' }
Write-Output 'Synthetic installed, absent, competing, opt-in and changed-editor checks passed.'
