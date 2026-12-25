@echo off
cd /d "%~dp0"
if not exist node_modules\pdf-lib call npm i pdf-lib
node server.mjs
pause
