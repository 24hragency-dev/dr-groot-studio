@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Apply Release Update.ps1" -Rollback -Restart
pause
