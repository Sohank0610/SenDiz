' Starts the SenDiz worker in the background, with no window. Stop it with stop-worker.cmd.
' Log: %TEMP%\sendiz-worker.log
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "cmd /c """ & folder & "\infra\worker-windows\loop.cmd""", 0, False
