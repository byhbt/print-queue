$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
try {
    $folder = [Environment]::GetFolderPath('SendTo')
    if (-not $folder) { throw 'The Windows SendTo folder was not found.' }
    $helper = Join-Path $PSScriptRoot 'send-to.ps1'
    if (-not (Test-Path -LiteralPath $helper)) { throw 'send-to.ps1 is missing.' }
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $folder 'Print Queue.lnk'))
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$helper`""
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.Save()
    [System.Windows.Forms.MessageBox]::Show('Installed Send to > Print Queue for this Windows user.', 'Print Queue') | Out-Null
} catch {
    [System.Windows.Forms.MessageBox]::Show("Setup failed: $($_.Exception.Message)", 'Print Queue') | Out-Null
    exit 1
}
