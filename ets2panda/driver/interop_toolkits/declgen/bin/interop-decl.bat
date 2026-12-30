@REM Copyright (c) 2026 Huawei Device Co., Ltd.
@REM Licensed under the Apache License, Version 2.0 (the "License");
@REM you may not use this file except in compliance with the License.
@REM You may obtain a copy of the License at
@REM
@REM     http://www.apache.org/licenses/LICENSE-2.0
@REM
@REM Unless required by applicable law or agreed to in writing, software
@REM distributed under the License is distributed on an "AS IS" BASIS,
@REM WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
@REM See the License for the specific language governing permissions and
@REM limitations under the License.

@REM ---------------------------------------------------------------------------
@REM  interop-decl startup script (Windows)
@REM
@REM  Node resolution (hvigorw/ohpm convention):
@REM    NODE_HOME - location of a Node home dir, checked first
@REM    or
@REM    a 'node' command on the PATH environment variable
@REM
@REM  Optional:
@REM    NODE_OPTS - extra options passed to node (e.g. "--max-old-space-size=8192")
@REM ---------------------------------------------------------------------------

@echo off
setlocal
set "INTEROP_DECL_CLI_JS=%~dp0..\lib\main.js"
if not defined NODE_COMPILE_CACHE set "NODE_COMPILE_CACHE=%TEMP%\interop-decl-node-compile-cache"

call :resolve_node %*
endlocal & exit /b %ERRORLEVEL%

:resolve_node
if not defined NODE_HOME (
  where node >nul 2>nul
  if errorlevel 1 (
    echo ERROR: Failed to find the executable 'node' command. Possible causes:
    echo   1. Node.js is not installed.
    echo   2. 'node' is not on the PATH, and NODE_HOME is not set to your Node.js installation.
    exit /b 1
  )
  call :check_entry
  if errorlevel 1 exit /b 1
  node %NODE_OPTS% "%INTEROP_DECL_CLI_JS%" %*
) else (
  if exist "%NODE_HOME%\node.exe" (
    call :check_entry
    if errorlevel 1 exit /b 1
    "%NODE_HOME%\node.exe" %NODE_OPTS% "%INTEROP_DECL_CLI_JS%" %*
  ) else (
    if exist "%NODE_HOME%\bin\node.exe" (
      call :check_entry
      if errorlevel 1 exit /b 1
      "%NODE_HOME%\bin\node.exe" %NODE_OPTS% "%INTEROP_DECL_CLI_JS%" %*
    ) else (
      echo ERROR: NODE_HOME is set to an invalid directory: %NODE_HOME%
      echo Please set NODE_HOME to the location where your Node.js is installed.
      exit /b 1
    )
  )
)
exit /b %ERRORLEVEL%

:check_entry
if exist "%INTEROP_DECL_CLI_JS%" exit /b 0
echo ERROR: Couldn't find the CLI entry: %INTEROP_DECL_CLI_JS%
echo        Build the package first (npm run build) or reinstall it.
exit /b 1
