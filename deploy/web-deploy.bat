@echo off
setlocal EnableExtensions EnableDelayedExpansion

:: ============================================================
::  WQN web release: pick a worktree, build, push, deploy to ECS
:: ============================================================
:: Everything that matters runs in WSL, where docker buildx lives; this
:: file only drives the menu and the hand-off. It mirrors
:: firmware/wqn-zectrix-note4/deploy.bat.
::
::   deploy/web-deploy.bat                    menu
::   deploy/web-deploy.bat D:/path/to/tree    explicit tree
::   set WQN_WEB_DIR=/home/x/WQN              explicit tree (WSL path)
::   set PLAN_ONLY=1                          print the plan, change nothing
::   set WQN_SKIP_REALTIME=1                  app only
::   set WQN_NO_MENU=1                        use the main checkout
::
:: ENV comes from the main Git worktree. Pass [tree] --env-file PATH to override.
:: ============================================================

set "WSL_DISTRO=Ubuntu"
set "OUT=%TEMP%\wqn-web-%RANDOM%%RANDOM%.txt"
set "ENV_ARG=%WQN_ENV_FILE%"
set "TREE_ARG="
:arguments
if "%~1"=="" goto :arguments_done
if /I "%~1"=="--env-file" (
  if "%~2"=="" exit /b 2
  set "ENV_ARG=%~2"
  shift /1
) else (
  if defined TREE_ARG exit /b 2
  set "TREE_ARG=%~1"
)
shift /1
goto :arguments
:arguments_done

:: This script in WSL terms; the helper sits next to it.
set "HELPER_DIR=%~dp0."
:: Repository root, so the default tree is the main checkout even if this
:: file is run from a copy. Empty stdin stops wsl.exe eating the console.
wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py --repo-root > "!OUT!" 2>&1 < nul
if errorlevel 1 (
  echo ERROR: cannot resolve the repository root:
  type "!OUT!"
  goto :fail
)
set "REPO_WSL="
for /f "usebackq delims=" %%R in ("!OUT!") do set "REPO_WSL=%%R"
if not defined REPO_WSL (
  echo ERROR: the helper printed no repository root.
  goto :fail
)

:: ---------- which tree? ----------
:: Priority: the first argument, then WQN_WEB_DIR, then the menu, then the
:: main checkout. The menu is skipped when stdin is redirected: timeout fails
:: on redirected input, the only reliable console test available in batch.
if defined TREE_ARG (
  set "WEB_DIR=!TREE_ARG!"
  goto :resolve
)
if defined WQN_WEB_DIR (
  set "WEB_DIR=!WQN_WEB_DIR!"
  goto :resolve
)
if /I "!WQN_NO_MENU!"=="1" goto :use_self
timeout /t 0 >nul 2>&1
if errorlevel 1 goto :use_self
call :pick
if errorlevel 1 goto :fail

:resolve
call :normalize "!WEB_DIR!"
if errorlevel 1 goto :fail
goto :banner

:use_self
set "WEB_DIR=!REPO_WSL!"
call :normalize "!WEB_DIR!"
if errorlevel 1 goto :fail

:banner
echo.
echo ========================================
echo  WQN Web Release
echo  Tree:  !WEB_DIR!
echo ========================================
echo.
set "REL_ARGS="
if /I "!WQN_SKIP_REALTIME!"=="1" set "REL_ARGS=--skip-realtime"
set "ACTION=--launch"
if /I "!PLAN_ONLY!"=="1" set "ACTION=--plan"
if defined ENV_ARG (
  wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py !ACTION! "!WEB_DIR!" --env-file "!ENV_ARG!" !REL_ARGS!
) else (
  wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py !ACTION! "!WEB_DIR!" !REL_ARGS!
)
if errorlevel 1 goto :fail

echo.
if /I "!PLAN_ONLY!"=="1" (echo Plan complete.) else (echo Web release complete.)
call :pause_if_interactive
endlocal
exit /b 0

:fail
echo.
echo Web release aborted.
call :pause_if_interactive
endlocal
exit /b 1

:: ---------- subroutines ----------

:pause_if_interactive
if exist "!OUT!" del /q "!OUT!"
if not defined WQN_CHILD pause
exit /b 0

:normalize
wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py --normalize "%~1" > "!OUT!" 2>&1 < nul
if errorlevel 1 (
  type "!OUT!"
  exit /b 1
)
for /f "usebackq delims=" %%R in ("!OUT!") do set "WEB_DIR=%%R"
exit /b 0

:pick
echo.
echo Scanning git worktrees...
wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py > "!OUT!" 2>&1 < nul
if errorlevel 1 (
  echo ERROR: cannot list worktrees:
  type "!OUT!"
  exit /b 1
)
echo.
type "!OUT!"
echo.
set "PICK="
set /p "PICK=Select tree [Enter = 1]: "
if not defined PICK set "PICK=1"
wsl -d %WSL_DISTRO% --cd "!HELPER_DIR!" -- python3 ./list_worktrees.py --resolve "!PICK!" > "!OUT!" 2>&1 < nul
if errorlevel 1 (
  echo ERROR: bad selection:
  type "!OUT!"
  exit /b 1
)
set "WEB_DIR="
for /f "usebackq delims=" %%P in ("!OUT!") do set "WEB_DIR=%%P"
if not defined WEB_DIR (
  echo ERROR: no tree selected.
  exit /b 1
)
exit /b 0
