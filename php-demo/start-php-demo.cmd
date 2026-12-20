@echo off
setlocal
call powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-php-demo.ps1" %*
if errorlevel 1 pause
endlocal
