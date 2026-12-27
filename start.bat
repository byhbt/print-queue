@echo off
cd /d "%~dp0"
if not exist node_modules\pdf-lib call npm i pdf-lib @pdf-lib/fontkit
if not exist node_modules\@pdf-lib\fontkit call npm i pdf-lib @pdf-lib/fontkit
node server.mjs
pause
