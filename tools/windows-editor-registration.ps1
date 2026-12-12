# Read-only checks for the packaged NSIS registration. The Explorer and
# Windows 11 Settings observations exercise the user's effective choice separately.
function Assert-EditorRegistration([string]$Binary, [bool]$Installed, [scriptblock]$ReadKey = {
    param($KeyPath)
    if (Test-Path -LiteralPath $KeyPath) { Get-Item -LiteralPath $KeyPath }
}) {
    $classes = 'HKLM:\Software\Classes'
    $capabilities = 'Software\MarkWriter\Capabilities'
    $app = "$classes\Applications\markwriter.exe"
    $progId = 'MarkWriter.Markdown'
    $command = '"{0}" --open-from-shell "%1"' -f $Binary
    function Assert-Value($Path, $Name, $Expected) {
        $key = & $ReadKey $Path
        $found = $key -and $key.GetValueNames() -contains $Name
        if ($Installed) {
            if (!$found -or $key.GetValue($Name) -ine $Expected) {
                throw "Missing or incorrect MarkWriter registration at $Path [$Name]."
            }
        } elseif ($found -and $key.GetValue($Name) -ieq $Expected) {
            throw "Removal left MarkWriter registration at $Path [$Name]."
        }
    }
    Assert-Value 'HKLM:\Software\RegisteredApplications' 'MarkWriter' $capabilities
    Assert-Value "HKLM:\$capabilities" 'ApplicationName' 'MarkWriter'
    Assert-Value "$classes\$progId\shell\open\command" '' $command
    Assert-Value "$app\shell\open\command" '' $command
    foreach ($ext in '.md', '.markdown') {
        Assert-Value "HKLM:\$capabilities\FileAssociations" $ext $progId
        Assert-Value "$classes\$ext\OpenWithProgids" $progId ''
        Assert-Value "$app\SupportedTypes" $ext ''
        if (!$Installed) { Assert-Value "$classes\$ext" '' $progId }
    }
}

# The effective OS fallback and a protected Settings choice are independent.
# Only keep original ProgIDs in the receipt. Never persist protected hashes.
function Assert-EditorChoice($State, $Extension, $Mode, $choice, $effective) {
    $key = $Extension.TrimStart('.')
    if ($Mode -eq 'OptIn') {
        if ($choice.ProgId -notin 'MarkWriter.Markdown', 'Applications\markwriter.exe' -or $choice.ProgId -ine $effective) {
            throw "Select MarkWriter for $Extension in Windows Settings and check the Shell resolution."
        }
    } elseif ($State.scenario -eq 'Unselected') {
        if ($choice) { throw "Unexpected user choice for $Extension. Restore the clean account checkpoint." }
    } else {
        if (!$choice.ProgId -or $choice.ProgId -match 'MarkWriter|OpenWith' -or $choice.ProgId -ine $effective) {
            throw "Select a competing editor for $Extension in Settings and verify the effective Shell ProgID."
        }
        if ($State.original.$key -and $State.original.$key -ine $choice.ProgId) {
            throw "The selected editor for $Extension changed."
        }
        $State.original.$key = $choice.ProgId
    }
}
