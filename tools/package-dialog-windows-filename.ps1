function Assert-PackageDialogWindow($Dialog, [IntPtr]$WindowHandle, [int]$OwnerProcessId, [string]$Title) {
    $current = $Dialog.Current
    if ($null -eq $current -or [IntPtr]$current.NativeWindowHandle -ne $WindowHandle -or
        $current.ProcessId -ne $OwnerProcessId -or $current.ClassName -ne '#32770' -or
        $current.Name -cne $Title -or $current.IsOffscreen) {
        throw 'The original visible package dialog no longer belongs to the expected window and process'
    }
}

function Wait-PackageDialogFileName {
    param(
        [IntPtr]$WindowHandle,
        [int]$OwnerProcessId,
        [string]$Title,
        [scriptblock]$ResolveDialog,
        [scriptblock]$FindFileName,
        [int]$Attempts = 300,
        [int]$PollMilliseconds = 100
    )

    if ($WindowHandle -eq [IntPtr]::Zero) { throw 'The package dialog has no native window handle' }
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $lastError = $null
    for ($attempt = 0; $attempt -lt $Attempts -and $timer.ElapsedMilliseconds -lt 30000; $attempt++) {
        try {
            $dialog = & $ResolveDialog $WindowHandle
            Assert-PackageDialogWindow $dialog $WindowHandle $OwnerProcessId $Title
            $fileName = & $FindFileName $dialog $OwnerProcessId
            if ($null -ne $fileName) {
                Assert-PackageDialogWindow $dialog $WindowHandle $OwnerProcessId $Title
                if ($timer.ElapsedMilliseconds -lt 30000) {
                    return [pscustomobject]@{ Dialog = $dialog; Field = $fileName.Field; Value = $fileName.Value }
                }
            }
        } catch {
            $hresult = $_.Exception.GetBaseException().HResult
            # Retry only the read: UIA element unavailable, timeout, or provider E_FAIL.
            if ($hresult -notin @(0x80040201, 0x80131505, 0x80004005)) { throw }
            $lastError = $_
        }
        $remaining = 30000 - $timer.ElapsedMilliseconds
        if ($attempt + 1 -lt $Attempts -and $remaining -gt 0) {
            Start-Sleep -Milliseconds ([int][Math]::Min($PollMilliseconds, $remaining))
        }
    }
    if ($null -ne $lastError) { throw $lastError }
    throw 'No File name input appeared in the original package dialog before the deadline'
}
