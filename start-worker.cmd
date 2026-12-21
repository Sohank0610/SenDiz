@echo off
rem Runs the SenDiz publishing worker on this laptop. Keep this window open: posts publish only while it runs.
cd /d "%~dp0"
title SenDiz worker
call pnpm worker:local
pause
