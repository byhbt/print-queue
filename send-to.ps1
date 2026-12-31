param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Show-Message($text) { [System.Windows.Forms.MessageBox]::Show($text, 'Print Queue') | Out-Null }
function Test-Refused($e) {
    while ($e) {
        if ($e -is [System.Net.Sockets.SocketException] -and $e.SocketErrorCode -eq 'ConnectionRefused') { return $true }
        $e = $e.InnerException
    }
    return $false
}

$temp = $null
$bundle = $null
$unknown = $false # the server may have added the files even though no answer arrived
try {
    if (-not $Paths -or $Paths.Count -gt 500) { throw 'Chọn từ 1 đến 500 tệp PDF. / Select 1 to 500 PDF files.' }
    $sources = @()
    foreach ($item in $Paths) {
        $file = Get-Item -LiteralPath $item
        if ($file.PSIsContainer -or $file.Extension -ine '.pdf' -or $file.Length -gt 100MB) {
            throw "Chỉ gửi được tệp PDF, tối đa 100 MB mỗi tệp. / Only PDF files up to 100 MB each:`n$item"
        }
        $sources += $file
    }
    # Explorer passes the clicked file first, so sort for a predictable order
    $sources = @($sources | Sort-Object Name)
    $root = Join-Path $PSScriptRoot '.sendto-intake'
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    $id = [Guid]::NewGuid().ToString('N')
    $temp = Join-Path $root ('.' + $id)
    New-Item -ItemType Directory -Path $temp | Out-Null
    $names = @()
    for ($i = 0; $i -lt $sources.Count; $i++) {
        Copy-Item -LiteralPath $sources[$i].FullName -Destination (Join-Path $temp "$i.pdf")
        $names += $sources[$i].Name
    }
    @{ files = @($names) } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $temp 'manifest.json') -Encoding UTF8
    $bundle = Join-Path $root $id
    Move-Item -LiteralPath $temp -Destination $bundle
    $temp = $null

    for ($attempt = 1; $attempt -le 2; $attempt++) {
        try {
            Invoke-RestMethod -Uri 'http://127.0.0.1:3000/intake' -Method Post -Headers @{ 'x-app' = '1' } -ContentType 'application/json' -Body (@{ id = $id } | ConvertTo-Json -Compress) -TimeoutSec 600 | Out-Null
            $unknown = $false
            break
        } catch {
            if ($_.Exception.Response) {
                $unknown = $false
                $reason = $_.ErrorDetails.Message
                try { $reason = ($reason | ConvertFrom-Json).error } catch {}
                throw "Print Queue từ chối tệp. / Print Queue rejected the files:`n$reason"
            }
            if (-not $unknown -and (Test-Refused $_.Exception)) {
                throw 'Print Queue chưa chạy. Hãy mở Print Queue rồi Send to lại. / Print Queue is not running. Start it, then send the files again.'
            }
            $unknown = $true
            if ($attempt -eq 2) { throw }
            # the same id is safe to send again: it cannot create a second customer
            Start-Sleep -Seconds 2
        }
    }

    try { Start-Process 'http://localhost:3000' }
    catch { Show-Message "Đã thêm vào hàng chờ, chưa in. Mở http://localhost:3000`nAdded to the queue, not printed. Open http://localhost:3000" }
} catch {
    $failure = $_.Exception.Message
    if ($unknown) {
        Show-Message "Không rõ tệp đã vào hàng chờ chưa. KIỂM TRA hàng chờ trước khi gửi lại.`nNot sure whether the files were added. CHECK the queue before sending again.`n`n$failure"
    } else {
        Show-Message "CHƯA thêm tệp nào. Tệp gốc không thay đổi.`nNothing was added. Your original files are unchanged.`n`n$failure"
    }
    exit 1
} finally {
    # after an unknown result the server may still be reading the copy, so leave it
    if (-not $unknown) {
        foreach ($copy in @($temp, $bundle)) {
            if ($copy -and (Test-Path -LiteralPath $copy)) {
                try { Remove-Item -LiteralPath $copy -Recurse -Force }
                catch { Show-Message "Không xóa được bản sao tạm. / A temporary copy could not be removed:`n$copy" }
            }
        }
    }
}
