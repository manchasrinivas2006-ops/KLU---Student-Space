@echo off
setlocal
cd /d "%~dp0" || exit /b 1
.\.venv\Scripts\python.exe dev.py
set "KLU_ST_EXIT=%errorlevel%"
pause
exit /b %KLU_ST_EXIT%
