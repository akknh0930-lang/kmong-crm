@echo off
setlocal
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update_core.ps1"
if errorlevel 1 (
  echo.
  echo [오류] 업데이트에 실패했습니다. 인터넷 연결을 확인한 뒤 다시 실행해 주세요.
)
echo.
pause
