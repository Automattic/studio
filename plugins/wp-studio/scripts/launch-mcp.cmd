@echo off
rem launch-mcp for Windows, where Codex runs this file for ./scripts/launch-mcp.
rem It starts bootstrap-mcp.mjs with the Node.js the ChatGPT app gives plugins,
rem or the one of its Codex runtime, recent enough to run the Studio CLI the
rem plugin carries, then with the one on PATH. Without a Node.js, it runs an
rem installed Studio CLI directly.
rem
rem stdout carries the MCP messages: anything else must go to stderr.
setlocal

set "RUNTIME_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
rem Search only absolute PATH directories, never the opened project.
set "STUDIO_SEARCH_PATH="
for %%d in ("%PATH:;=" "%") do (
	set "SEARCH_DIR=%%~d"
	call :add_search_dir
)
set "NODE=%STUDIO_NODE%"
if not defined NODE if exist "%CODEX_MCP_NODE_PATH%" set "NODE=%CODEX_MCP_NODE_PATH%"
if not defined NODE if exist "%RUNTIME_NODE%" set "NODE=%RUNTIME_NODE%"
if not defined NODE for /f "delims=" %%n in ('""%SystemRoot%\System32\where.exe" "$STUDIO_SEARCH_PATH:node.exe" 2^>nul"') do if not defined NODE set "NODE=%%n"
if defined NODE (
	"%NODE%" "%~dp0bootstrap-mcp.mjs"
	exit /b
)

for /f "delims=" %%s in ('""%SystemRoot%\System32\where.exe" "$STUDIO_SEARCH_PATH:studio.exe" "$STUDIO_SEARCH_PATH:studio.cmd" "$STUDIO_SEARCH_PATH:studio.bat" 2^>nul"') do (
	call "%%s" mcp
	exit /b
)

echo WordPress Studio needs Node.js 22 or later, or the Studio desktop app. 1>&2
exit /b 1

:add_search_dir
if not defined SEARCH_DIR exit /b
if "%SEARCH_DIR:~0,2%"=="\\" goto append_search_dir
if "%SEARCH_DIR:~1,2%"==":\" goto append_search_dir
if "%SEARCH_DIR:~1,2%"==":/" goto append_search_dir
exit /b

:append_search_dir
if defined STUDIO_SEARCH_PATH (
	set "STUDIO_SEARCH_PATH=%STUDIO_SEARCH_PATH%;%SEARCH_DIR%"
) else (
	set "STUDIO_SEARCH_PATH=%SEARCH_DIR%"
)
exit /b
