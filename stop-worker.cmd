@echo off
rem Stops the SenDiz worker, however it was started.
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object { $_.CommandLine -like '*worker-windows\loop.cmd*' -or $_.CommandLine -like '*start-worker.cmd*' }; if ($p) { $p | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }; 'SenDiz worker stopped.' } else { 'SenDiz worker was not running.' }"
timeout /t 4 >nul
