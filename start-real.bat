@echo off
cd /d "%~dp0"
if not exist node_modules\pdf-lib call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer
if not exist node_modules\@pdf-lib\fontkit call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer
if not exist node_modules\pdf-to-printer call npm i pdf-lib @pdf-lib/fontkit pdf-to-printer
set REAL_PRINT=1
node server.mjs
pause
