@echo off
cd /d "%~dp0"
set "KL_ERP_APPROVED_ADAPTER_FACTORY=backend.klu_provider:create_provider"
set "KL_ERP_APPROVED_LOGIN_ORIGIN=https://newerp.kluniversity.in"
set "KL_ERP_APPROVED_SUBMIT_URL=https://newerp.kluniversity.in/index.php?r=site%%2Flogin"
.\.venv\Scripts\python.exe dev.py
pause
