@echo off
setlocal enabledelayedexpansion

rem Save original code page
for /f "tokens=2 delims=:" %%i in ('"%SystemRoot%\System32\chcp.com"') do set "ORIGINAL_CP=%%i"
set ORIGINAL_CP=!ORIGINAL_CP: =!

rem Set code page to UTF-8
"%SystemRoot%\System32\chcp.com" 65001 >nul

set BUNDLED_NODE_EXECUTABLE=%~dp0node.exe
set "CLI_SCRIPT=%~dp0..\cli\main.mjs"

rem Prevent node from printing warnings about NODE_OPTIONS being ignored
set NODE_OPTIONS=

if exist "%BUNDLED_NODE_EXECUTABLE%" (
	"!BUNDLED_NODE_EXECUTABLE!" "!CLI_SCRIPT!" %*
) else (
	if not exist "!CLI_SCRIPT!" (
		set "CLI_SCRIPT=%~dp0..\dist\cli\main.mjs"
	)
	set "PATH_NODE_EXECUTABLE="
	for /f "delims=" %%i in ('"%SystemRoot%\System32\where.exe" $PATH:node.exe 2^>nul') do (
		if not defined PATH_NODE_EXECUTABLE set "PATH_NODE_EXECUTABLE=%%i"
	)
	if not defined PATH_NODE_EXECUTABLE (
		echo Node.js was not found on PATH. Install Node.js or reinstall Studio. >&2
		"%SystemRoot%\System32\chcp.com" !ORIGINAL_CP! >nul
		exit /b 1
	)
	"!PATH_NODE_EXECUTABLE!" "!CLI_SCRIPT!" %*
)

set "EXIT_CODE=!ERRORLEVEL!"

rem Restore original code page
"%SystemRoot%\System32\chcp.com" !ORIGINAL_CP! >nul

endlocal
exit /b !EXIT_CODE!
