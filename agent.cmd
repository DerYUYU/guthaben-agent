@echo off
rem Startet den guthaben-agent mit dem API-Schluessel aus Pane (nie aus dem Abo).
setlocal
set "RUNPANE=%PANE_RUNPANE_BIN%"
if not defined RUNPANE set "RUNPANE=%USERPROFILE%\.pane\bin\runpane.cmd"
call "%RUNPANE%" secrets exec --project claude-api --only ANTHROPIC_API_KEY -- node "%~dp0src\cli.js" %*
