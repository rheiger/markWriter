$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'package-dialog-windows-filename.ps1')

function Assert-Equal($Actual, $Expected, [string]$Message) {
    if ($Actual -ne $Expected) { throw "$Message (expected $Expected, got $Actual)" }
}

function Read-Failure([scriptblock]$Action) {
    try { & $Action } catch { return $_.Exception.GetBaseException() }
    throw 'Expected the operation to fail'
}

$window = [pscustomobject]@{ Current = [pscustomobject]@{
    NativeWindowHandle = 1234
    ProcessId = 2860
    ClassName = '#32770'
    Name = 'Open'
    IsOffscreen = $false
} }
$options = @{ WindowHandle = [IntPtr]1234; OwnerProcessId = 2860; Title = 'Open'; Attempts = 3; PollMilliseconds = 0 }
$field = [pscustomobject]@{ Field = 'edit'; Value = 'pattern' }

foreach ($retryable in @(0x80040201, 0x80131505, 0x80004005)) {
    $calls = @{ Resolve = 0; Find = 0 }
    $selection = Wait-PackageDialogFileName @options -ResolveDialog {
        param($Handle)
        Assert-Equal $Handle $options.WindowHandle 'Each lookup uses the original HWND'
        $calls.Resolve++
        $window
    } -FindFileName {
        param($Dialog, $OwnerProcessId)
        Assert-Equal $Dialog $window 'Discovery uses the revalidated window'
        Assert-Equal $OwnerProcessId 2860 'Discovery uses the original process'
        $calls.Find++
        if ($calls.Find -eq 1) {
            throw [System.Reflection.TargetInvocationException]::new(
                [System.Runtime.InteropServices.COMException]::new('Unrecognized error.', $retryable))
        }
        $field
    }
    Assert-Equal $calls.Resolve 2 'Transient failure reacquires the window'
    Assert-Equal $calls.Find 2 'Transient failure recovers on the second lookup'
    Assert-Equal $selection.Dialog $window 'The selected window is returned'
    Assert-Equal $selection.Field $field.Field 'The selected filename field is returned'
    Assert-Equal $selection.Value $field.Value 'The selected value pattern is returned'
}
Write-Output 'PASS: recoverable HRESULTs reacquire the original dialog'

$calls = @{ Resolve = 0 }
$failure = Read-Failure {
    Wait-PackageDialogFileName @options -ResolveDialog { $calls.Resolve++; $window } -FindFileName {
        throw [System.Runtime.InteropServices.COMException]::new('Persistent provider failure', 0x80004005)
    }
}
Assert-Equal $calls.Resolve 3 'Persistent errors stop after the attempt limit'
Assert-Equal $failure.HResult 0x80004005 'Persistent errors retain the provider HRESULT'
Assert-Equal $failure.Message 'Persistent provider failure' 'Persistent errors retain their cause'

$calls = @{ Resolve = 0 }
$failure = Read-Failure {
    Wait-PackageDialogFileName @options -ResolveDialog { $calls.Resolve++; $window } -FindFileName {
        throw [System.UnauthorizedAccessException]::new('Access denied')
    }
}
Assert-Equal $calls.Resolve 1 'Access denial fails immediately'
Assert-Equal $failure.Message 'Access denied' 'Access denial retains its cause'
Write-Output 'PASS: persistent errors are bounded and unexpected errors fail immediately'

foreach ($identity in @{ NativeWindowHandle = 4321; ProcessId = 1364; ClassName = 'Other'; Name = 'Save As'; IsOffscreen = $true }.GetEnumerator()) {
    $expected = $window.Current.($identity.Key)
    try {
        $window.Current.($identity.Key) = $identity.Value
        $failure = Read-Failure {
            Wait-PackageDialogFileName @options -ResolveDialog { $window } -FindFileName { throw 'Foreign file input was inspected' }
        }
        Assert-Equal $failure.Message 'The original visible package dialog no longer belongs to the expected window and process' "Reject changed $($identity.Key)"
    } finally {
        $window.Current.($identity.Key) = $expected
    }
}
$failure = Read-Failure {
    Wait-PackageDialogFileName @options -ResolveDialog { $window } -FindFileName {
        $window.Current.Name = 'Save As'
        $field
    }
}
Assert-Equal $failure.Message 'The original visible package dialog no longer belongs to the expected window and process' 'Reject a dialog replaced during field discovery'
Write-Output 'PASS: changed window identity fails before input is returned'

$parserErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'package-dialog-windows.ps1'), [ref]$null, [ref]$parserErrors)
Assert-Equal $parserErrors.Count 0 'The production dialog script parses'
$waitCalls = @($ast.FindAll({ param($node)
    $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Wait-PackageDialogFileName'
}, $true))
Assert-Equal $waitCalls.Count 1 'The production script performs one bounded lookup'
$mutations = @($ast.FindAll({ param($node)
    $node -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
        $node.Member.Value -in @('SetValue', 'SetText', 'Invoke', 'Click', 'SetForegroundWindow')
}, $true))
Assert-Equal $mutations.Count 5 'The production script has one write and confirmation per supported mechanism'
foreach ($mutation in $mutations) {
    Assert-Equal ($mutation.Extent.StartOffset -ge $waitCalls[0].Extent.EndOffset) $true 'Mutations are outside and after the retry'
}
Write-Output 'PASS: production writes and confirmations stay outside the retry'
