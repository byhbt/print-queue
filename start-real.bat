@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\pdf-lib call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer
if not exist node_modules\@pdf-lib\fontkit call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer
if not exist node_modules\pdf-to-printer call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer

if /i "%PROCESSOR_ARCHITEW6432%"=="ARM64" goto sumatra_arm64
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" goto sumatra_arm64
if /i "%PROCESSOR_ARCHITEW6432%"=="AMD64" goto sumatra_x64
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" goto sumatra_x64
echo Real printing requires 64-bit Windows (x64 or ARM64).
pause
exit /b 1

:sumatra_x64
set "SUMATRA_FILE=SumatraPDF-prerel-64.exe"
set "SUMATRA_URL=https://www.sumatrapdfreader.org/dl/prerel/26233/SumatraPDF-prerel-64.exe"
set "SUMATRA_SHA256=dcd3b67bd678a1c8ac4fea75c90ed00da958a205713ca8be98b9b08e9dceb3e5"
goto get_sumatra

:sumatra_arm64
set "SUMATRA_FILE=SumatraPDF-prerel-arm64.exe"
set "SUMATRA_URL=https://www.sumatrapdfreader.org/dl/prerel/26233/SumatraPDF-prerel-arm64.exe"
set "SUMATRA_SHA256=38ae60f9db92931a37ed0e02fd8a3fe09050c0a5f3dbedbfc4f832dce068cadf"

:get_sumatra
set "SUMATRA_PDF_PATH=%~dp0.print-runtime\%SUMATRA_FILE%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $p=$env:SUMATRA_PDF_PATH; $h=$env:SUMATRA_SHA256; $actual=if(Test-Path -LiteralPath $p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash}else{''}; if($actual -ne $h){$dir=Split-Path -Parent $p; New-Item -ItemType Directory -Force -Path $dir | Out-Null; $tmp=$p+'.download'; Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue; Invoke-WebRequest -Uri $env:SUMATRA_URL -OutFile $tmp; if((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash -ne $h){Remove-Item -LiteralPath $tmp -Force; throw 'SumatraPDF checksum mismatch.'}; Move-Item -LiteralPath $tmp -Destination $p -Force}"
if errorlevel 1 (
  echo Could not install the verified SumatraPDF print engine.
  pause
  exit /b 1
)

set REAL_PRINT=1
node server.mjs
pause
