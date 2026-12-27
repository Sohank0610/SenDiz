@echo off
rem Keeps the SenDiz worker running, without a window. Started by start-worker-background.vbs.
cd /d "%~dp0..\.."
set LOG=%TEMP%\sendiz-worker.log
curl -s -m 5 http://localhost:8081/healthz >nul 2>&1 && exit /b 0
echo ==== started %DATE% %TIME% > "%LOG%"
:again
call pnpm worker:local >> "%LOG%" 2>&1
echo ==== worker ended %DATE% %TIME%, starting again in 15 seconds >> "%LOG%"
ping -n 16 127.0.0.1 >nul
goto again
